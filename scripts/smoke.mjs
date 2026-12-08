import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const baseUrl = new URL(process.argv[2] ?? process.env.SMOKE_BASE_URL ?? 'http://127.0.0.1:5000');
const peerUrl = process.env.SMOKE_PEER_URL ? new URL(process.env.SMOKE_PEER_URL) : null;
const fixture = randomUUID().slice(0, 8);
const password = randomUUID() + randomUUID();
const adminPassword = process.env.SMOKE_ADMIN_PASSWORD;
const adminEmail = process.env.SMOKE_ADMIN_EMAIL?.trim().toLowerCase();
assert.ok(adminEmail && adminPassword, 'Yalıtılmış test veritabanı için SMOKE_ADMIN_EMAIL ve SMOKE_ADMIN_PASSWORD gerekiyor.');
const studentEmail = `student-${fixture}@exam-test.invalid`;
const instructorEmail = `instructor-${fixture}@exam-test.invalid`;
const otherStudentEmail = `other-student-${fixture}@exam-test.invalid`;
const otherInstructorEmail = `other-instructor-${fixture}@exam-test.invalid`;

if (peerUrl) {
  assert.notEqual(peerUrl.origin, baseUrl.origin, 'SMOKE_PEER_URL ikinci API sürecine işaret etmeli.');
}

function client(origin = baseUrl) {
  let cookie;

  const request = async (method, path, { body, headers, status = 200 } = {}) => {
    const url = new URL(path, origin);
    const response = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        ...(cookie && { Cookie: cookie }),
        ...(!['GET', 'HEAD', 'OPTIONS'].includes(method) && { 'X-Exam-Request': '1' }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });

    const loginCookie = response.headers.get('set-cookie');
    if (loginCookie) cookie = loginCookie.split(';', 1)[0];

    const content = await response.text();
    const message = `${method} ${url.origin}${path} → ${response.status}${content ? ` ${content.slice(0, 400)}` : ''}`;
    assert.equal(response.status, status, message);

    return content && response.headers.get('content-type')?.includes('json')
      ? JSON.parse(content)
      : content;
  };
  request.cookie = () => cookie;
  return request;
}

async function step(label, action) {
  const result = await action();
  console.log(`✓ ${label}`);
  return result;
}

async function login(actor, email, role, credential = password) {
  const user = await actor('POST', '/api/auth/login', { body: { email, password: credential } });
  assert.equal(user.email, email);
  assert.equal(user.role, role);
  assert.deepEqual(await actor('GET', '/api/auth/me'), user);
  return user;
}

const anonymous = client();
const admin = client();
const instructor = client();
const student = client();
const peerStudent = peerUrl ? client(peerUrl) : null;
const otherStudent = client();
const otherInstructor = client();

await step('Sağlık, giriş koruması ve yetkili hesap kurulumu', async () => {
  assert.equal((await anonymous('GET', '/api/health')).status, 'ok');
  await anonymous('GET', '/api/auth/me', { status: 401 });
  const credentials = { email: adminEmail, password: adminPassword };
  await anonymous('POST', '/api/auth/login', { headers: { 'X-Exam-Request': '' }, body: credentials, status: 403 });
  await anonymous('POST', '/api/auth/login', {
    headers: { Origin: 'https://other-origin.invalid' }, body: credentials, status: 403,
  });
  await anonymous('POST', '/api/auth/login', {
    body: { email: adminEmail, password: 'yanlış parola' }, status: 401,
  });
  const administrator = await login(admin, adminEmail, 'admin', adminPassword);
  if (process.env.SMOKE_FRESH_DB === '1') {
    assert.deepEqual(await admin('GET', '/api/users'), [administrator]);
    assert.deepEqual(await admin('GET', '/api/exams'), []);
  }
  const expected = await Promise.all([
    [studentEmail, 'student'], [instructorEmail, 'instructor'],
    [otherStudentEmail, 'student'], [otherInstructorEmail, 'instructor'],
  ].map(async ([email, role]) => {
    const created = await admin('POST', '/api/users', {
      body: { email, role, name: `Test ${role}`, password }, status: 201,
    });
    assert.deepEqual(Object.keys(created).sort(), ['email', 'id', 'name', 'role']);
    return created;
  }));
  const listed = await admin('GET', '/api/users');
  assert.ok(listed.some(({ id }) => id === administrator.id));
  for (const user of expected) assert.ok(listed.some(({ id }) => id === user.id));
  const userRequest = { email: studentEmail, name: 'Test öğrenci', password, role: 'student' };
  await admin('POST', '/api/users', { body: { ...userRequest, email: studentEmail.toUpperCase() }, status: 409 });
  await admin('POST', '/api/users', { body: { ...userRequest, role: 'owner' }, status: 400 });
  await admin('POST', '/api/users', { body: { ...userRequest, password: 'short' }, status: 400 });
  await Promise.all([
    login(student, studentEmail, 'student'), login(instructor, instructorEmail, 'instructor'),
    login(otherStudent, otherStudentEmail, 'student'), login(otherInstructor, otherInstructorEmail, 'instructor'),
  ]);
  await student('POST', '/api/users', { body: userRequest, status: 403 });
  await student('GET', '/api/users', { status: 403 });
  await student('GET', '/api/questions', { status: 403 });
  assert.deepEqual(await instructor('GET', '/api/questions'), []);
});

if (peerStudent) {
  await step('İkinci API sağlıklı ve bağımsız oturum açılabiliyor', async () => {
    assert.equal((await peerStudent('GET', '/api/health')).status, 'ok');
    await peerStudent('GET', '/api/auth/me', { status: 401 });
    const primaryUser = await student('GET', '/api/auth/me');
    const peerUser = await login(peerStudent, studentEmail, 'student');
    assert.deepEqual(peerUser, primaryUser);
  });
}

const topics = [`Duman ${fixture} A`, `Duman ${fixture} B`];
const correctOptions = new Map();

await step('Eğitmen soru bankasına test verilerini ekliyor', async () => {
  for (const topic of topics) {
    for (const [correctIndex, difficulty] of ['easy', 'medium', 'hard'].entries()) {
      const body = {
        prompt: `${topic} için ${difficulty} seviyesinde örnek soru?`,
        topic,
        difficulty,
        options: ['Birinci', 'İkinci', 'Üçüncü', 'Dördüncü'],
        correctIndex,
      };
      const question = await instructor('POST', '/api/questions', { body });
      assert.ok(question.id);
      correctOptions.set(question.id, correctIndex);
    }
  }
  const questions = await instructor('GET', '/api/questions');
  for (const [id, correctIndex] of correctOptions) {
    assert.equal(questions.find((question) => question.id === id)?.correctIndex, correctIndex);
  }
});

async function createExam(mode, { published = true, durationMinutes = 5 } = {}) {
  const body = {
    title: `Duman testi ${fixture} ${mode}`,
    mode,
    durationMinutes,
    topicQuotas: topics.map((topic) => ({ topic, count: 2 })),
    published,
  };
  const exam = await instructor('POST', '/api/exams', { body });
  assert.ok(exam.id);
  assert.equal(exam.mode, mode);
  assert.equal(exam.published, published);
  assert.equal(exam.questionCount, 4);
  return exam;
}

function startExam(exam, actor = student) {
  return actor('POST', `/api/exams/${exam.id}/sessions`);
}

function getQuestion(session) {
  const question = session.currentQuestion;
  assert.ok(question, 'Aktif oturumda soru bulunmalı.');
  assert.deepEqual(Object.keys(question).sort(), ['difficulty', 'id', 'options', 'prompt', 'topic']);
  assert.ok(correctOptions.has(question.id), 'Soru sınavın konu kotalarından seçilmeli.');
  assert.equal(question.options.length, 4);
  return question;
}

function answerBody(question, correct) {
  const correctIndex = correctOptions.get(question.id);
  return {
    questionId: question.id,
    optionIndex: correct ? correctIndex : (correctIndex + 1) % question.options.length,
    requestId: randomUUID(),
  };
}

function answer(session, body, { actor = student, status = 200 } = {}) {
  return actor('POST', `/api/sessions/${session.id}/answers`, { body, status });
}

function report(exam) {
  return instructor('GET', `/api/exams/${exam.id}/report`);
}

const adaptive = await createExam('adaptive');
const adaptiveSession = await step('Adaptif sınav, süre, tekrar denetimi ve konu dağılımı', async () => {
  const startedAt = Date.now();
  const sessions = peerStudent
    ? await Promise.all([startExam(adaptive), startExam(adaptive, peerStudent)])
    : [await startExam(adaptive)];
  let [session] = sessions;
  if (peerStudent) {
    assert.deepEqual(sessions[1], session, 'Eşzamanlı başlatma iki süreçte aynı oturumu döndürmeli.');
  }
  assert.equal(session.status, 'active');
  const deadline = Date.parse(session.deadline);
  assert.ok(Math.abs(deadline - startedAt - adaptive.durationMinutes * 60_000) < 15_000);
  assert.equal((await startExam(adaptive)).id, session.id);
  await instructor('GET', `/api/sessions/${session.id}`, { status: 403 });
  await student('GET', `/api/exams/${adaptive.id}/report`, { status: 403 });
  await otherStudent('GET', `/api/sessions/${session.id}`, { status: 404 });
  await otherInstructor('GET', `/api/exams/${adaptive.id}/report`, { status: 404 });

  const first = getQuestion(session);
  assert.equal(first.difficulty, 'medium');
  const firstAnswer = answerBody(first, true);
  const duplicates = await Promise.all([
    answer(session, firstAnswer),
    answer(session, firstAnswer, { actor: peerStudent ?? student }),
  ]);
  assert.deepEqual(duplicates[0], duplicates[1]);
  [session] = duplicates;
  assert.equal(session.answeredCount, 1);
  await answer(session, { ...firstAnswer, requestId: randomUUID() }, { status: 409 });
  await answer(session, {
    ...firstAnswer, optionIndex: (firstAnswer.optionIndex + 1) % first.options.length,
  }, { status: 409 });
  assert.deepEqual(await answer(session, firstAnswer), session);

  const eventPath = `/api/sessions/${session.id}/events`;
  const tabEvent = { eventId: randomUUID(), type: 'tab_hidden' };
  const tabRequest = { body: tabEvent, status: 204 };
  await Promise.all([
    student('POST', eventPath, tabRequest),
    (peerStudent ?? student)('POST', eventPath, tabRequest),
  ]);
  for (const body of [{ eventId: randomUUID(), type: 'fullscreen_exit' }, {
    eventId: randomUUID(), type: 'connection_restored',
  }]) {
    await student('POST', eventPath, { body, status: 204 });
  }

  const seen = [first];
  // On the second visit to topic A, its medium question has already been used.
  const remainingAnswers = [
    { difficulty: 'hard', correct: false },
    { difficulty: 'easy', correct: false },
    { difficulty: 'easy', correct: true },
  ];
  for (const [index, { difficulty, correct }] of remainingAnswers.entries()) {
    const question = getQuestion(session);
    assert.equal(question.difficulty, difficulty);
    assert.ok(seen.every(({ id }) => id !== question.id));
    seen.push(question);
    session = await answer(session, answerBody(question, correct));
    assert.equal(session.answeredCount, index + 2);
  }
  for (const topic of topics) assert.equal(seen.filter((question) => question.topic === topic).length, 2);
  assert.equal(session.currentQuestion, null);
  return session;
});

function submit(session) {
  return student('POST', `/api/sessions/${session.id}/submit`);
}

const completedAdaptive = await step('Otomatik puanlama, sonuçlar, risk ve eğitmen incelemesi', async () => {
  const completed = await submit(adaptiveSession);
  assert.equal(completed.status, 'submitted');
  assert.deepEqual(completed.result, { score: 50, correctCount: 2, questionCount: 4 });
  assert.deepEqual(await submit(completed), completed);

  const results = await student('GET', '/api/results');
  const result = results.find(({ sessionId }) => sessionId === completed.id);
  assert.equal(result?.score, 50);
  assert.equal(result.examId, adaptive.id);
  assert.ok(Number.isFinite(Date.parse(result.completedAt)));

  const statistics = await report(adaptive);
  assert.equal(statistics.attemptCount, 1);
  assert.equal(statistics.completedCount, 1);
  assert.equal(statistics.mean, 50);
  assert.equal(statistics.median, 50);
  assert.equal(statistics.stdDev, 0);
  assert.equal(statistics.distribution.reduce((total, band) => total + band.count, 0), 1);
  const answered = statistics.questions.filter(({ answeredCount }) => answeredCount > 0);
  assert.equal(answered.length, 4);
  assert.deepEqual(answered.map(({ correctRate }) => correctRate > 0).sort(), [false, false, true, true]);
  assert.ok(answered.every(({ averageSeconds }) => Number.isFinite(averageSeconds) && averageSeconds >= 0));

  const attempt = statistics.attempts.find(({ id }) => id === completed.id);
  assert.equal(attempt?.riskScore, 15);
  assert.equal(attempt.reviewStatus, 'pending');
  assert.deepEqual(attempt.events.map(({ type }) => type).sort(), ['connection_restored', 'fullscreen_exit', 'tab_hidden']);
  assert.ok(attempt.events.every(({ at }) => Number.isFinite(Date.parse(at))));

  const path = `/api/sessions/${completed.id}/review`;
  await student('PATCH', path, { body: { status: 'reviewed' }, status: 403 });
  await instructor('PATCH', path, { body: { status: 'reviewed' }, status: 204 });
  const reviewed = (await report(adaptive)).attempts.find(({ id }) => id === completed.id);
  assert.equal(reviewed?.reviewStatus, 'reviewed');
  assert.equal(reviewed.riskScore, 15);
  assert.equal(reviewed.score, 50);
  return { completed, result };
});

if (peerStudent) {
  await step('İki API aynı PostgreSQL oturumunu ve sonucunu görüyor', async () => {
    const { completed, result } = completedAdaptive;
    const peerSession = await peerStudent('GET', `/api/sessions/${completed.id}`);
    assert.deepEqual(peerSession, completed);
    const peerResults = await peerStudent('GET', '/api/results');
    assert.deepEqual(peerResults.find(({ sessionId }) => sessionId === completed.id), result);
  });
}

await step('Sabit sınav taslak, yayın ve puanlama akışı', async () => {
  const fixed = await createExam('fixed', { published: false });
  const path = `/api/exams/${fixed.id}`;
  assert.ok(!(await student('GET', '/api/exams')).some(({ id }) => id === fixed.id));
  await student('POST', `${path}/sessions`, { status: 404 });
  await instructor('PATCH', `${path}/publication`, { body: { published: true } });
  assert.ok((await student('GET', '/api/exams')).some(({ id }) => id === fixed.id));

  let session = await startExam(fixed);
  const riskEvents = Array.from({ length: 11 }, () => ({ eventId: randomUUID(), type: 'fullscreen_exit' }));
  await Promise.all(riskEvents.map((body) => student('POST', `/api/sessions/${session.id}/events`, { body, status: 204 })));
  for (let index = 0; index < fixed.questionCount; index += 1) {
    session = await answer(session, answerBody(getQuestion(session), true));
  }
  const completed = await submit(session);
  assert.equal(completed.status, 'submitted');
  assert.equal(completed.result.score, 100);
  assert.deepEqual(await startExam(fixed), completed);
  const statistics = await report(fixed);
  assert.equal(statistics.attemptCount, 1);
  assert.equal(statistics.attempts[0].riskScore, 100);
});

if (process.env.SMOKE_DEADLINE === '1') {
  await step('Sunucu süre bitiminde oturumu kapatıyor', async () => {
    const timed = await createExam('fixed', { durationMinutes: 1 });
    const session = await startExam(timed);
    const request = answerBody(getQuestion(session), true);
    const remaining = Date.parse(session.deadline) - Date.now();
    assert.ok(remaining > 0 && remaining <= 65_000);
    console.log('  Bir dakikalık sınav süresinin dolması bekleniyor.');
    await delay(remaining + 200);
    const rejected = await answer(session, request, { actor: peerStudent ?? student });
    const expired = await student('GET', `/api/sessions/${session.id}`);
    assert.deepEqual(rejected, expired);
    assert.equal(expired.status, 'expired');
    assert.equal(expired.answeredCount, 0);
    assert.equal(expired.result.score, 0);
    const results = await student('GET', '/api/results');
    assert.equal(results.find(({ sessionId }) => sessionId === expired.id)?.score, 0);
  });
}

await step('Çıkışın ardından eski çerez kullanılamıyor', async () => {
  const oldCookie = student.cookie();
  await student('POST', '/api/auth/logout', { status: 204 });
  await student('GET', '/api/auth/me', { status: 401 });
  await anonymous('GET', '/api/auth/me', { headers: { Cookie: oldCookie }, status: 401 });
  if (peerStudent) {
    await client(peerUrl)('GET', '/api/auth/me', { headers: { Cookie: oldCookie }, status: 401 });
    await peerStudent('POST', '/api/auth/logout', { status: 204 });
    await peerStudent('GET', '/api/auth/me', { status: 401 });
  }
});

await step('Parola değişikliği eski API oturumlarını kapatıyor', async () => {
  const secondSession = client(peerUrl ?? baseUrl);
  await login(secondSession, otherStudentEmail, 'student');
  const newPassword = randomUUID() + randomUUID();
  await otherStudent('POST', '/api/auth/password', { body: { currentPassword: password, newPassword }, status: 204 });
  await secondSession('GET', '/api/auth/me', { status: 401 });
  await otherStudent('POST', '/api/auth/login', { body: { email: otherStudentEmail, password }, status: 401 });
  await login(otherStudent, otherStudentEmail, 'student', newPassword);
});

await step('Tekrarlanan hatalı girişler sınırlandırılıyor', async () => {
  const email = `unused-${fixture}@exam-test.invalid`;
  for (let attempt = 0; attempt < 8; attempt++) {
    await anonymous('POST', '/api/auth/login', { body: { email, password }, status: 401 });
  }
  await anonymous('POST', '/api/auth/login', { body: { email, password }, status: 429 });
});

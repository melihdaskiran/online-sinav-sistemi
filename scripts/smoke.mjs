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

  const request = async (method, path, { body, headers, status = 200, expectRetryAfter = false, withStatus = false } = {}) => {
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
    const message = `${method} ${url.origin}${path} → ${response.status}`;
    assert.ok((Array.isArray(status) ? status : [status]).includes(response.status), message);
    if (expectRetryAfter) {
      const retryAfter = response.headers.get('retry-after');
      assert.match(retryAfter ?? '', /^[1-9]\d*$/, 'Retry-After pozitif bir saniye değeri olmalı.');
      assert.ok(Number(retryAfter) <= 60, 'Bekleme süresi limit penceresini aşmamalı.');
      assert.match(content, new RegExp(`${retryAfter} saniye`), 'Yanıt mesajı aynı bekleme süresini göstermeli.');
    }

    const data = content && response.headers.get('content-type')?.includes('json')
      ? JSON.parse(content)
      : content;
    return withStatus ? { status: response.status, data } : data;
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
const concurrentStudent = peerStudent ?? client();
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
    assert.deepEqual(Object.keys(created).sort(), ['disabled', 'email', 'id', 'name', 'role']);
    assert.equal(created.disabled, false);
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
const questionsById = new Map();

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
      questionsById.set(question.id, { correctIndex, difficulty });
    }
  }
  const questions = await instructor('GET', '/api/questions');
  for (const [id, expected] of questionsById) {
    const question = questions.find((entry) => entry.id === id);
    assert.equal(question?.correctIndex, expected.correctIndex);
    assert.equal(question.difficulty, expected.difficulty);
  }
});

function examAccess(opensIn = -60_000, closesIn = 600_000, studentEmails = [studentEmail]) {
  const now = Date.now();
  return {
    opensAt: new Date(now + opensIn).toISOString(),
    closesAt: new Date(now + closesIn).toISOString(),
    studentEmails,
  };
}

function examRequest(mode, { published = true, durationMinutes = 5, access = examAccess() } = {}) {
  return {
    title: `Duman testi ${fixture} ${mode}`,
    mode,
    durationMinutes,
    topicQuotas: topics.map((topic) => ({ topic, count: 2 })),
    published,
    ...access,
  };
}

async function createExam(mode, options) {
  const body = examRequest(mode, options);
  const exam = await instructor('POST', '/api/exams', { body });
  assert.ok(exam.id);
  assert.equal(exam.mode, mode);
  assert.equal(exam.published, body.published);
  assert.equal(exam.questionCount, 4);
  return exam;
}

function startExam(exam, actor = student) {
  return actor('POST', `/api/exams/${exam.id}/sessions`);
}

function getQuestion(session) {
  const question = session.currentQuestion;
  assert.ok(question, 'Aktif oturumda soru bulunmalı.');
  assert.deepEqual(Object.keys(question).sort(), ['id', 'options', 'prompt', 'topic']);
  assert.ok(questionsById.has(question.id), 'Soru sınavın konu kotalarından seçilmeli.');
  assert.equal(question.options.length, 4);
  return question;
}

function answerBody(question, correct) {
  const { correctIndex } = questionsById.get(question.id);
  return {
    questionId: question.id,
    optionIndex: correct ? correctIndex : (correctIndex + 1) % question.options.length,
    requestId: randomUUID(),
  };
}

function answer(session, body, { actor = student, status = 200 } = {}) {
  return actor('POST', `/api/sessions/${session.id}/answers`, { body, status });
}

function saveDraft(session, body, { actor = student, status = 200 } = {}) {
  return actor('PUT', `/api/sessions/${session.id}/answer-draft`, { body, status });
}

function report(exam) {
  return instructor('GET', `/api/exams/${exam.id}/report`);
}

function heartbeat(session, actor = student, status = 204) {
  return actor('POST', `/api/sessions/${session.id}/heartbeat`, { status });
}

async function examFor(actor, exam) {
  return (await actor('GET', '/api/exams')).find(({ id }) => id === exam.id);
}

async function assertHiddenGrade(actor, session) {
  assert.equal((await actor('GET', `/api/sessions/${session.id}`)).result, null);
  const result = await resultFor(actor, session);
  assert.equal(result?.score, null);
  assert.equal(result.correctCount, null);
  assert.equal(result.topics, null);
  assert.equal(result.resultsPublishedAt, null);
  return result;
}

async function resultFor(actor, session) {
  const results = await actor('GET', '/api/results');
  return results.find(({ sessionId }) => sessionId === session.id);
}

await step('Ders sahipliği, aynı adlı konular ve geçmiş sınavın soru kopyası korunuyor', async () => {
  const addCourse = (name, actor = instructor) => actor('POST', '/api/courses', { body: { name }, status: 201 });
  const addTopic = (course, name, actor = instructor) => actor('POST', `/api/courses/${course.id}/topics`, { body: { name }, status: 201 });
  const first = await addCourse('Algoritmalar');
  const second = await addCourse('Veri yapıları');
  const foreign = await addCourse('Algoritmalar', otherInstructor);
  const topicA = await addTopic(first, 'Ağaçlar');
  const topicB = await addTopic(second, 'Ağaçlar');
  const foreignTopic = await addTopic(foreign, 'Ağaçlar', otherInstructor);
  assert.notEqual(topicA.id, topicB.id);
  const courses = await instructor('GET', '/api/courses');
  assert.ok(courses.some(course => course.id === first.id && course.topics.some(topic => topic.id === topicA.id)));
  assert.ok(courses.some(course => course.name === 'Genel' && course.topics.some(topic => topic.name === topics[0])));
  assert.ok(courses.every(course => course.id !== foreign.id));
  await student('GET', '/api/courses', { status: 403 });
  await otherInstructor('PATCH', `/api/courses/${first.id}/topics/${topicA.id}`, { body: { name: 'Yetkisiz' }, status: 404 });

  const original = { prompt: 'İlk sürümde hangi cevap doğru?', topicId: topicA.id, difficulty: 'easy',
    options: ['Eski doğru', 'Eski yanlış'], correctIndex: 0 };
  const bankQuestion = await instructor('POST', '/api/questions', { body: original });
  const questionB = await instructor('POST', '/api/questions', {
    body: { ...original, topicId: topicB.id, prompt: 'İkinci dersteki farklı soru?' },
  });
  await instructor('POST', '/api/questions', { body: { ...original, topicId: foreignTopic.id }, status: 404 });
  const questionPath = `/api/questions/${bankQuestion.id}`;
  await otherInstructor('PUT', questionPath, { body: { ...original, topicId: foreignTopic.id }, status: 404 });
  await otherInstructor('PATCH', `${questionPath}/archive`, { body: { archived: true }, status: 404 });

  const examBody = { ...examRequest('fixed'), topicQuotas: [topicA, topicB].map(({ id }) => ({ topicId: id, count: 1 })) };
  const frozenExam = await instructor('POST', '/api/exams', { body: examBody });
  assert.equal(frozenExam.questionCount, 2);
  assert.deepEqual(new Set(frozenExam.topicQuotas.map(quota => quota.topicId)), new Set([topicA.id, topicB.id]));
  const edited = await instructor('PUT', questionPath, {
    body: { ...original, prompt: 'Güncellenmiş soru metni?', correctIndex: 1 },
  });
  assert.equal(edited.correctIndex, 1);
  const renamed = await instructor('PATCH', `/api/courses/${first.id}/topics/${topicA.id}`, { body: { name: 'Arama ağaçları' } });
  assert.equal(renamed.name, 'Arama ağaçları');
  assert.equal((await instructor('PATCH', `${questionPath}/archive`, { body: { archived: true } })).archived, true);
  await instructor('POST', '/api/exams', { body: examBody, status: 400 });

  let session = await startExam(frozenExam);
  assert.equal(session.currentQuestion.id, bankQuestion.id);
  assert.equal(session.currentQuestion.prompt, original.prompt);
  assert.equal(session.currentQuestion.topic, topicA.name);
  assert.deepEqual(session.currentQuestion.options, original.options);
  session = await answer(session, { questionId: bankQuestion.id, optionIndex: 0, requestId: randomUUID() });
  assert.equal(session.currentQuestion.id, questionB.id);
  await answer(session, { questionId: questionB.id, optionIndex: 0, requestId: randomUUID() });
  await student('POST', `/api/sessions/${session.id}/submit`);
  const frozenReport = await report(frozenExam);
  assert.equal(frozenReport.attempts.find(attempt => attempt.id === session.id)?.score, 100);

  assert.equal((await instructor('PATCH', `${questionPath}/archive`, { body: { archived: false } })).archived, false);
  const newExam = await instructor('POST', '/api/exams', { body: examBody });
  const newSession = await startExam(newExam);
  assert.equal(newSession.currentQuestion.prompt, edited.prompt);
  assert.equal(newSession.currentQuestion.topic, renamed.name);
});

await step('Cevap taslağı iki API arasında kalıcı, sürümlü ve onaydan önce puanlanmıyor', async () => {
  const exam = await createExam('fixed');
  const current = await startExam(exam);
  const question = getQuestion(current);
  const first = { questionId: question.id, optionIndex: answerBody(question, false).optionIndex, expectedVersion: 0 };
  const reader = peerStudent ?? student;
  assert.equal(current.answerDraft, undefined);
  await saveDraft(current, first, { actor: otherStudent, status: 404 });
  await saveDraft(current, first, { actor: instructor, status: 403 });
  await saveDraft(current, { ...first, optionIndex: question.options.length }, { status: 400 });

  const saved = await saveDraft(current, first);
  assert.deepEqual(saved.answerDraft, { questionId: question.id, optionIndex: first.optionIndex, version: 1 });
  assert.equal(saved.answeredCount, 0);
  assert.deepEqual(saved.currentQuestion, question);
  assert.equal(saved.result, null);
  assert.deepEqual(await reader('GET', `/api/sessions/${current.id}`), saved);
  assert.deepEqual(await saveDraft(current, first, { actor: reader }), saved);

  const correct = answerBody(question, true);
  await saveDraft(current, { ...first, optionIndex: correct.optionIndex }, { status: 409 });
  const updated = await saveDraft(current, {
    questionId: question.id, optionIndex: correct.optionIndex, expectedVersion: 1,
  }, { actor: reader });
  assert.deepEqual(updated.answerDraft, { questionId: question.id, optionIndex: correct.optionIndex, version: 2 });
  assert.equal(updated.answeredCount, 0);
  assert.equal((await report(exam)).questions.reduce((total, item) => total + item.answeredCount, 0), 0);
  await saveDraft(current, first, { status: 409 });
  assert.deepEqual(await student('GET', `/api/sessions/${current.id}`), updated);

  await answer(current, { ...first, expectedVersion: 1, requestId: randomUUID() }, { status: 409 });
  await answer(current, { ...first, expectedVersion: 2, requestId: randomUUID() }, { status: 409 });
  await answer(current, correct, { status: 409 });
  await answer(current, { ...correct, expectedVersion: 1 }, { status: 409 });
  assert.deepEqual(await reader('GET', `/api/sessions/${current.id}`), updated);
  const confirmed = await answer(current, { ...correct, expectedVersion: 2 });
  assert.equal(confirmed.answeredCount, 1);
  assert.equal(confirmed.answerDraft, undefined);
  assert.notEqual(confirmed.currentQuestion.id, question.id);
  assert.deepEqual(await answer(current, correct, { actor: reader }), confirmed);
  await saveDraft(current, { ...first, expectedVersion: 2 }, { actor: reader, status: 409 });

  const nextQuestion = getQuestion(confirmed);
  // A simultaneous edit from another tab must see the winner after waiting for its lock.
  const contenders = await Promise.all([student, reader].map((actor, optionIndex) =>
    actor('PUT', `/api/sessions/${confirmed.id}/answer-draft`, {
      body: { questionId: nextQuestion.id, optionIndex, expectedVersion: 0 },
      status: [200, 409], withStatus: true,
    })));
  assert.deepEqual(contenders.map(result => result.status).sort(), [200, 409]);
  const accepted = contenders.findIndex(result => result.status === 200);
  const winner = contenders[accepted].data;
  assert.deepEqual(winner.answerDraft, {
    questionId: nextQuestion.id, optionIndex: accepted, version: 1,
  });
  assert.equal(winner.answeredCount, 1);
  assert.deepEqual(await reader('GET', `/api/sessions/${current.id}`), winner);
  assert.deepEqual(await startExam(exam), winner);
  const submitted = await student('POST', `/api/sessions/${current.id}/submit`);
  assert.equal(submitted.answeredCount, 1);
  assert.equal(submitted.answerDraft, undefined);
  assert.equal((await report(exam)).attempts.find(({ id }) => id === current.id)?.score, 25);
});

await step('Katılım oranı atanan öğrenciler üzerinden hesaplanıyor ve özet kişisel veri içermiyor', async () => {
  const exam = await createExam('adaptive', { access: examAccess(-60_000, 600_000, [studentEmail, otherStudentEmail]) });
  const path = `/api/exams/${exam.id}/report/summary`;
  assert.equal((await instructor('GET', path)).participationRate, 0);
  const session = await startExam(exam);
  const summary = await instructor('GET', path);
  assert.equal(summary.assignedCount, 2);
  assert.equal(summary.absentCount, 1);
  assert.equal(summary.participationRate, 0.5);
  assert.equal(summary.completedCount, 0);
  assert.equal(summary.attempts, undefined);
  assert.ok(!JSON.stringify(summary).includes(studentEmail));
  assert.deepEqual((await report(exam)).attempts[0].selectionSteps, []);
  await student('POST', `/api/sessions/${session.id}/submit`);
});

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
  await student('GET', `/api/exams/${adaptive.id}/report/summary`, { status: 403 });
  await otherStudent('GET', `/api/sessions/${session.id}`, { status: 404 });
  await otherInstructor('GET', `/api/exams/${adaptive.id}/report`, { status: 404 });
  await otherInstructor('GET', `/api/exams/${adaptive.id}/report/summary`, { status: 404 });

  await step('Eşzamanlı giriş yalnızca farklı geçerli oturumlardan ve bir kez kaydediliyor', async () => {
    if (!peerStudent) await login(concurrentStudent, studentEmail, 'student');
    assert.ok(concurrentStudent.cookie() && concurrentStudent.cookie() !== student.cookie(), 'İki ayrı giriş gerekiyor.');
    await heartbeat(session, anonymous, 401);
    await heartbeat(session, instructor, 403);
    await heartbeat(session, otherStudent, 404);
    await heartbeat({ id: randomUUID() }, student, 404);
    await student('POST', `/api/sessions/${session.id}/heartbeat`, {
      headers: { 'X-Exam-Request': '' }, status: 403,
    });
    await student('POST', `/api/sessions/${session.id}/events`, {
      body: { eventId: randomUUID(), type: 'parallel_login' }, status: 400,
    });

    await heartbeat(session);
    await heartbeat(session);
    assert.equal((await report(adaptive)).attempts[0].riskScore, 0);
    await Promise.all([heartbeat(session), heartbeat(session, concurrentStudent)]);
    await Promise.all([heartbeat(session, concurrentStudent), heartbeat(session)]);
    const { events, riskScore } = (await report(adaptive)).attempts[0];
    assert.deepEqual(events.map(({ type }) => type), ['parallel_login']);
    assert.equal(riskScore, 15);
  });

  const first = getQuestion(session);
  assert.equal(questionsById.get(first.id).difficulty, 'medium');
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
    assert.equal(questionsById.get(question.id).difficulty, difficulty);
    assert.ok(seen.every(({ id }) => id !== question.id));
    seen.push(question);
    const request = answerBody(question, correct);
    if (index === remainingAnswers.length - 1) {
      const finalResponses = await Promise.all([
        answer(session, request), answer(session, request, { actor: peerStudent ?? student }),
      ]);
      assert.deepEqual(finalResponses[0], finalResponses[1]);
      [session] = finalResponses;
    } else {
      session = await answer(session, request);
    }
    assert.equal(session.answeredCount, index + 2);
  }
  for (const topic of topics) assert.equal(seen.filter((question) => question.topic === topic).length, 2);
  assert.equal(session.currentQuestion, null);
  assert.equal(session.status, 'submitted');
  return session;
});

function submit(session) {
  return student('POST', `/api/sessions/${session.id}/submit`);
}

const completedAdaptive = await step('Otomatik puanlama, sonuçlar, risk ve eğitmen incelemesi', async () => {
  const completed = adaptiveSession;
  assert.equal(completed.status, 'submitted');
  assert.equal(completed.result, null);
  assert.deepEqual(await submit(completed), completed);

  const result = await assertHiddenGrade(student, completed);
  assert.equal(result.examId, adaptive.id);
  assert.ok(Number.isFinite(Date.parse(result.completedAt)));

  const statistics = await report(adaptive);
  const { attempts, ...summary } = statistics;
  assert.deepEqual(await instructor('GET', `/api/exams/${adaptive.id}/report/summary`), summary);
  assert.equal(statistics.attemptCount, 1);
  assert.equal(statistics.completedCount, 1);
  assert.equal(statistics.assignedCount, 1);
  assert.equal(statistics.participationRate, 1);
  assert.equal(statistics.absentCount, 0);
  assert.match(await instructor('GET', `/api/exams/${adaptive.id}/report.csv`), /Ham puanları karşılaştırırken/);
  assert.equal(statistics.mean, 50);
  assert.equal(statistics.median, 50);
  assert.equal(statistics.stdDev, 0);
  assert.equal(statistics.distribution.reduce((total, band) => total + band.count, 0), 1);
  const answered = statistics.questions.filter(({ answeredCount }) => answeredCount > 0);
  assert.equal(answered.length, 4);
  assert.ok(statistics.questions.every(question => question.quality.code === 'adaptive'));
  assert.deepEqual(answered.map(({ correctRate }) => correctRate > 0).sort(), [false, false, true, true]);
  assert.ok(answered.every(({ averageSeconds }) => Number.isFinite(averageSeconds) && averageSeconds >= 0));

  const attempt = attempts.find(({ id }) => id === completed.id);
  assert.equal(attempt?.riskScore, 30);
  assert.deepEqual(attempt.selectionSteps.map(step => step.targetDifficulty), ['medium', 'hard', 'medium', 'easy']);
  assert.deepEqual(attempt.selectionSteps.map(step => step.selectedDifficulty), ['medium', 'hard', 'easy', 'easy']);
  assert.deepEqual(attempt.selectionSteps.map(step => step.correct), [true, false, false, true]);
  assert.equal(attempt.riskFactors.find(factor => factor.type === 'connection_restored').weight, 0);
  assert.equal(attempt.riskFactors.reduce((sum, factor) => sum + factor.count * factor.weight, 0), 30);
  assert.equal(attempt.reviewStatus, 'pending');
  assert.deepEqual(attempt.events.map(({ type }) => type).sort(), [
    'connection_restored', 'fullscreen_exit', 'parallel_login', 'tab_hidden',
  ]);
  assert.ok(attempt.events.every(({ at }) => Number.isFinite(Date.parse(at))));

  const path = `/api/sessions/${completed.id}/review`;
  await student('PATCH', path, { body: { status: 'reviewed' }, status: 403 });
  await instructor('PATCH', path, { body: { status: 'reviewed' }, status: 204 });
  const reviewed = (await report(adaptive)).attempts.find(({ id }) => id === completed.id);
  assert.equal(reviewed?.reviewStatus, 'reviewed');
  assert.equal(reviewed.riskScore, 30);
  assert.equal(reviewed.score, 50);
  return completed;
});

if (peerStudent) {
  await step('İki API aynı PostgreSQL oturumunu ve yayımlanmamış sonuç durumunu görüyor', async () => {
    const peerSession = await peerStudent('GET', `/api/sessions/${completedAdaptive.id}`);
    assert.deepEqual(peerSession, completedAdaptive);
    await assertHiddenGrade(peerStudent, completedAdaptive);
  });

  await step('İki API eşzamanlı sınav oturumlarını ve aynı oturumdaki işlemleri doğru kaydediyor', async () => {
    const peerInstructor = client(peerUrl);
    await login(peerInstructor, instructorEmail, 'instructor');
    const sharedExam = await createExam('fixed', { access: examAccess(-60_000, 600_000, [studentEmail, otherStudentEmail]) });
    const separateExam = await createExam('fixed');
    const [shared, resumed, other, separate] = await Promise.all([
      startExam(sharedExam), startExam(sharedExam, peerStudent),
      startExam(sharedExam, otherStudent), startExam(separateExam, peerStudent),
    ]);
    assert.deepEqual(shared, resumed);
    assert.equal(new Set([shared.id, other.id, separate.id]).size, 3);
    assert.equal(shared.examId, sharedExam.id);
    assert.equal(other.examId, sharedExam.id);
    assert.equal(separate.examId, separateExam.id);

    const sharedQuestion = getQuestion(shared);
    const competing = [answerBody(sharedQuestion, true), answerBody(sharedQuestion, false)];
    const reviewPath = `/api/sessions/${shared.id}/review`;
    const event = { eventId: randomUUID(), type: 'tab_hidden' };
    await Promise.all([
      otherStudent('GET', `/api/sessions/${shared.id}`, { status: 404 }),
      peerStudent('GET', `/api/sessions/${other.id}`, { status: 404 }),
      otherInstructor('PATCH', reviewPath, { body: { status: 'reviewed' }, status: 404 }),
    ]);
    const [first, second, otherSaved, separateSaved] = await Promise.all([
      answer(shared, competing[0], { status: [200, 409] }),
      answer(shared, competing[1], { actor: peerStudent, status: [200, 409] }),
      answer(other, answerBody(getQuestion(other), true), { actor: otherStudent }),
      answer(separate, answerBody(getQuestion(separate), false), { actor: peerStudent }),
      peerInstructor('PATCH', reviewPath, { body: { status: 'reviewed' }, status: 204 }),
      peerStudent('POST', `/api/sessions/${shared.id}/events`, { body: event, status: 204 }),
    ]);
    const accepted = [first, second].findIndex(value => value?.id === shared.id);
    assert.ok(accepted >= 0, 'Aynı soruya gelen iki farklı cevaptan biri kabul edilmeli.');
    assert.equal([first, second].filter(value => value?.id === shared.id).length, 1);
    assert.equal(typeof [first, second][1 - accepted]?.message, 'string');
    assert.equal(otherSaved.answeredCount, 1);
    assert.equal(separateSaved.answeredCount, 1);
    const [read, replay] = await Promise.all([
      peerStudent('GET', `/api/sessions/${shared.id}`), answer(shared, competing[accepted]),
    ]);
    assert.equal(read.answeredCount, 1);
    assert.deepEqual(read, replay);

    const [submitted, repeatedSubmit, otherSubmitted, separateSubmitted] = await Promise.all([
      submit(shared), peerStudent('POST', `/api/sessions/${shared.id}/submit`),
      otherStudent('POST', `/api/sessions/${other.id}/submit`), submit(separate),
    ]);
    assert.deepEqual(submitted, repeatedSubmit);
    for (const result of [submitted, otherSubmitted, separateSubmitted]) {
      assert.equal(result.status, 'submitted');
      assert.equal(result.answeredCount, 1);
      assert.equal(result.result, null);
    }

    const [sharedReport, peerReport, separateReport] = await Promise.all([
      report(sharedExam), peerInstructor('GET', `/api/exams/${sharedExam.id}/report`), report(separateExam),
    ]);
    assert.deepEqual(sharedReport, peerReport);
    assert.equal(sharedReport.attemptCount, 2);
    assert.equal(sharedReport.completedCount, 2);
    assert.equal(sharedReport.questions.reduce((total, item) => total + item.answeredCount, 0), 2);
    const sharedAttempt = sharedReport.attempts.find(({ id }) => id === shared.id);
    assert.equal(sharedAttempt.score, accepted === 0 ? 25 : 0);
    assert.equal(sharedAttempt.reviewStatus, 'reviewed');
    assert.equal(sharedAttempt.riskScore, 5);
    assert.deepEqual(sharedAttempt.events.map(({ id, type }) => [id, type]), [[event.eventId, event.type]]);
    assert.equal(sharedReport.attempts.find(({ id }) => id === other.id).score, 25);
    assert.equal(separateReport.attemptCount, 1);
    assert.equal(separateReport.attempts.find(({ id }) => id === separate.id).score, 0);
    for (const [actor, ownSession, foreignSession] of [[peerStudent, shared, other], [otherStudent, other, shared]]) {
      await assertHiddenGrade(actor, ownSession);
      assert.equal(await resultFor(actor, foreignSession), undefined);
    }
  });
}

if (process.env.SMOKE_LIVE === '1') {
  await step('SignalR sınav sahibine yetkili ve verisiz bildirim iletiyor', async () => {
    const negotiate = '/api/live-exams/negotiate?negotiateVersion=1';
    await anonymous('POST', negotiate, { status: 401 });
    await student('POST', negotiate, { status: 403 });
    await instructor('POST', negotiate, { headers: { 'X-Exam-Request': '' }, status: 403 });

    const exam = await createExam('fixed');
    const { probeLiveExam } = await import('./signalr-probe.mjs');
    let session;
    await probeLiveExam({
      baseUrl,
      examId: exam.id,
      instructorCookie: instructor.cookie(),
      otherInstructorCookie: otherInstructor.cookie(),
      changes: [
        async () => {
          session = await startExam(exam);
          assert.equal(session.status, 'active');
        },
        async () => {
          for (let index = 0; index < exam.questionCount; index += 1) {
            session = await answer(session, answerBody(getQuestion(session), true));
          }
          assert.equal(session.status, 'submitted');
        },
      ],
    });
    assert.equal((await report(exam)).completedCount, 1);
  });
}

await step('Atama, katılım aralığı ve sabit sınavın puanlanması', async () => {
  await instructor('POST', '/api/exams', { body: examRequest('fixed', { access: null }), status: 400 });
  const fixed = await createExam('fixed', { published: false, access: null });
  const path = `/api/exams/${fixed.id}`;
  assert.equal(fixed.availability, 'draft');
  assert.equal(await examFor(student, fixed), undefined);
  await student('POST', `${path}/sessions`, { status: 404 });
  await instructor('PATCH', `${path}/publication`, { body: { published: true }, status: 409 });

  const invalidAccess = [
    examAccess(60_000, 0),
    examAccess(0, 60_000, []),
    examAccess(0, 60_000, ['invalid-email']),
    examAccess(0, 60_000, [studentEmail, studentEmail.toUpperCase()]),
    examAccess(0, 60_000, ['missing-student@exam-test.invalid']),
    examAccess(0, 60_000, [instructorEmail]),
    examAccess(0, 60_000, Array.from({ length: 101 }, (_, index) => `student-${index}@exam-test.invalid`)),
  ];
  for (const body of invalidAccess) {
    await instructor('PATCH', `${path}/access`, { body, status: 400 });
  }
  await otherInstructor('PATCH', `${path}/access`, { body: examAccess(), status: 404 });

  const upcoming = examAccess(60_000, 600_000);
  const configured = await instructor('PATCH', `${path}/access`, { body: upcoming });
  assert.deepEqual(configured.studentEmails, [studentEmail]);
  assert.equal(Date.parse(configured.opensAt), Date.parse(upcoming.opensAt));
  await instructor('PATCH', `${path}/publication`, { body: { published: true } });
  const listed = await examFor(student, fixed);
  assert.equal(listed?.availability, 'upcoming');
  assert.deepEqual(listed.studentEmails, []);
  assert.equal(listed.hasAttempts, false);
  assert.equal(await examFor(otherStudent, fixed), undefined);
  await student('POST', `${path}/sessions`, { status: 409 });
  await otherStudent('POST', `${path}/sessions`, { status: 404 });
  await instructor('PATCH', `${path}/access`, { body: examAccess(), status: 409 });

  await instructor('PATCH', `${path}/publication`, { body: { published: false } });
  await instructor('PATCH', `${path}/access`, { body: examAccess() });
  await instructor('PATCH', `${path}/publication`, { body: { published: true } });
  assert.equal((await examFor(student, fixed))?.availability, 'open');

  let session = await startExam(fixed);
  const inProgress = await examFor(student, fixed);
  assert.equal(inProgress?.availability, 'in_progress');
  assert.equal(inProgress.hasAttempts, true);
  await instructor('PATCH', `${path}/access`, { body: examAccess(), status: 409 });
  await instructor('PATCH', `${path}/publication`, { body: { published: false }, status: 409 });
  const riskEvents = Array.from({ length: 11 }, () => ({ eventId: randomUUID(), type: 'fullscreen_exit' }));
  await Promise.all(riskEvents.map((body) => student('POST', `/api/sessions/${session.id}/events`, { body, status: 204 })));
  for (let index = 0; index < fixed.questionCount; index += 1) {
    session = await answer(session, answerBody(getQuestion(session), true));
  }
  const completed = session;
  assert.equal(completed.status, 'submitted');
  assert.equal(completed.result, null);
  assert.deepEqual(await startExam(fixed), completed);
  assert.equal((await examFor(student, fixed))?.availability, 'completed');
  await heartbeat(completed);
  await heartbeat(completed, concurrentStudent);
  const statistics = await report(fixed);
  assert.equal(statistics.attemptCount, 1);
  assert.equal(statistics.attempts[0].riskScore, 100);
  assert.equal(statistics.attempts[0].score, 100);
  assert.ok(statistics.attempts[0].events.every(({ type }) => type === 'fullscreen_exit'));
});

await step('Kapanıştan sonra yalnızca sınav sahibi notları yayımlayabiliyor', async () => {
  const access = examAccess(-60_000, 8_000, [studentEmail, otherStudentEmail]);
  const [graded, unattended] = await Promise.all([
    createExam('fixed', { access }), createExam('fixed', { access }),
  ]);
  const session = await startExam(graded);
  assert.equal(Date.parse(session.deadline), Date.parse(access.closesAt));
  const accepted = answerBody(getQuestion(session), true);
  const answered = await answer(session, accepted);
  assert.equal(answered.answeredCount, 1);
  const completed = await submit(answered);
  assert.equal(completed.status, 'submitted');
  assert.equal(completed.result, null);
  const otherEnrollment = await examFor(otherStudent, graded);
  assert.equal(otherEnrollment?.availability, 'open');
  assert.equal(otherEnrollment.hasAttempts, false);
  assert.deepEqual(otherEnrollment.studentEmails, []);

  const publicationPath = `/api/exams/${graded.id}/results-publication`;
  await instructor('PATCH', publicationPath, { status: 409 });
  await otherInstructor('PATCH', publicationPath, { status: 404 });
  await student('PATCH', publicationPath, { status: 403 });
  assert.equal((await startExam(graded)).result, null);
  assert.equal((await answer(completed, accepted)).result, null);
  await assertHiddenGrade(student, completed);
  if (peerStudent) await assertHiddenGrade(peerStudent, completed);
  assert.equal((await report(graded)).attempts[0].score, 25);

  await delay(Math.max(0, Date.parse(access.closesAt) - Date.now() + 200));
  assert.equal((await examFor(student, unattended))?.availability, 'closed');
  await student('POST', `/api/exams/${unattended.id}/sessions`, { status: 409 });
  await instructor('PATCH', `/api/exams/${unattended.id}/results-publication`, { status: 409 });

  const released = await instructor('PATCH', publicationPath);
  assert.ok(Date.parse(released.resultsPublishedAt) >= Date.parse(access.closesAt));
  const reader = peerStudent ?? student;
  const publishedSession = await reader('GET', `/api/sessions/${completed.id}`);
  assert.deepEqual(publishedSession.result, { score: 25, correctCount: 1, questionCount: 4 });
  const result = await resultFor(reader, completed);
  assert.equal(result?.score, 25);
  assert.equal(result.correctCount, 1);
  assert.equal(result.resultsPublishedAt, released.resultsPublishedAt);
  assert.deepEqual(result.topics, graded.topicQuotas.map(({ topic, topicId, count }, index) => ({
    topic, topicId, questionCount: count, answeredCount: index === 0 ? 1 : 0, correctCount: index === 0 ? 1 : 0,
  })));
  assert.equal(result.topics.reduce((sum, topic) => sum + topic.questionCount, 0), result.questionCount);
  assert.ok((await report(graded)).questions.every(question => question.quality.code === 'insufficient'));
  assert.equal((await examFor(reader, graded))?.resultsPublishedAt, released.resultsPublishedAt);
  assert.equal(await resultFor(otherStudent, completed), undefined);
});

if (process.env.SMOKE_DEADLINE === '1') {
  await step('Sunucu süre bitiminde oturumu kapatıyor', async () => {
    const timed = await createExam('fixed', {
      durationMinutes: 1, access: examAccess(-60_000, 600_000, [studentEmail, otherStudentEmail]),
    });
    const [session, other] = await Promise.all([startExam(timed), startExam(timed, otherStudent)]);
    const request = answerBody(getQuestion(session), true);
    const otherRequest = answerBody(getQuestion(other), true);
    const draft = { questionId: request.questionId, optionIndex: request.optionIndex, expectedVersion: 0 };
    assert.equal((await saveDraft(session, draft)).answerDraft?.version, 1);
    await student('POST', `/api/sessions/${session.id}/events`, {
      body: { eventId: randomUUID(), type: 'connection_restored' }, status: 204,
    });
    const remaining = Math.max(Date.parse(session.deadline), Date.parse(other.deadline)) - Date.now();
    assert.ok(remaining > 0 && remaining <= 65_000);
    console.log('  Bir dakikalık sınav süresinin dolması bekleniyor.');
    await delay(remaining + 200);
    assert.equal((await instructor('GET', `/api/exams/${timed.id}/report/summary`)).completedCount, 2);
    const [rejected, expired, otherExpired, statistics, lateDraft] = await Promise.all([
      answer(session, request, { actor: peerStudent ?? student }),
      student('GET', `/api/sessions/${session.id}`),
      answer(other, otherRequest, { actor: otherStudent }),
      report(timed),
      saveDraft(session, { ...draft, expectedVersion: 1 }, { actor: peerStudent ?? student }),
      heartbeat(session), heartbeat(session, concurrentStudent),
    ]);
    assert.deepEqual(rejected, expired);
    assert.deepEqual(lateDraft, expired);
    for (const [actor, attempt] of [[student, expired], [otherStudent, otherExpired]]) {
      assert.equal(attempt.status, 'expired');
      assert.equal(attempt.answeredCount, 0);
      assert.equal(attempt.answerDraft, undefined);
      assert.equal(attempt.result, null);
      await assertHiddenGrade(actor, attempt);
    }
    assert.equal(statistics.completedCount, 2);
    for (const { id, status, score, events } of statistics.attempts) {
      assert.equal(status, 'expired');
      assert.equal(score, 0);
      assert.deepEqual(events.map(({ type }) => type), id === session.id ? ['connection_restored'] : []);
    }
  });
}

await step('Çıkışın ardından eski çerez kullanılamıyor', async () => {
  const oldCookie = student.cookie();
  await student('POST', '/api/auth/logout', { status: 204 });
  await student('GET', '/api/auth/me', { status: 401 });
  await anonymous('GET', '/api/auth/me', { headers: { Cookie: oldCookie }, status: 401 });
  if (peerStudent) {
    await client(peerUrl)('GET', '/api/auth/me', { headers: { Cookie: oldCookie }, status: 401 });
  }
  await concurrentStudent('POST', '/api/auth/logout', { status: 204 });
  await concurrentStudent('GET', '/api/auth/me', { status: 401 });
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
  await anonymous('POST', '/api/auth/login', { body: { email, password }, status: 429, expectRetryAfter: true });
});


await step('Hesap kapatma, tek kullanımlık kurtarma ve yönetici denetim kaydı', async () => {
  const email = `recover-${fixture}@exam-test.invalid`;
  const created = await admin('POST', '/api/users', {
    body: { email, role: 'student', name: 'Kurtarma testi', password }, status: 201,
  });
  const path = `/api/users/${created.id}`;
  const recoveryPath = `${path}/password-recovery`;
  const adminUser = await admin('GET', '/api/auth/me');
  const account = client();
  const secondary = client(peerUrl ?? baseUrl);

  await instructor('GET', '/api/audit', { status: 403 });
  await instructor('PATCH', `${path}/status`, { body: { disabled: true }, status: 403 });
  await admin('PATCH', `/api/users/${adminUser.id}/status`, { body: { disabled: true }, status: 409 });
  await login(account, email, 'student');
  await login(secondary, email, 'student');
  assert.equal((await admin('PATCH', `${path}/status`, { body: { disabled: true } })).disabled, true);
  await account('GET', '/api/auth/me', { status: 401 });
  await secondary('GET', '/api/auth/me', { status: 401 });
  await account('POST', '/api/auth/login', { body: { email, password }, status: 401 });
  await admin('POST', recoveryPath, { status: 409 });
  assert.equal((await admin('PATCH', `${path}/status`, { body: { disabled: false } })).disabled, false);
  await account('GET', '/api/auth/me', { status: 401 });
  await login(account, email, 'student');

  const obsolete = await admin('POST', recoveryPath);
  const replaced = await admin('POST', recoveryPath);
  assert.match(replaced.code, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(Date.parse(replaced.expiresAt) - Date.now() > 13 * 60_000);
  assert.ok(Date.parse(replaced.expiresAt) - Date.now() <= 15 * 60_000);
  assert.notEqual(replaced.code, obsolete.code);
  const newPassword = randomUUID() + randomUUID();
  const body = { email, code: replaced.code, newPassword };
  await anonymous('POST', '/api/auth/recover', { body: { ...body, code: obsolete.code }, status: 400 });
  const recoveries = await Promise.all([
    anonymous('POST', '/api/auth/recover', { body, status: [204, 400] }),
    client(peerUrl ?? baseUrl)('POST', '/api/auth/recover', { body, status: [204, 400] }),
  ]);
  assert.equal(recoveries.filter(response => response === '').length, 1);
  await account('GET', '/api/auth/me', { status: 401 });
  await account('POST', '/api/auth/login', { body: { email, password }, status: 401 });
  await login(account, email, 'student', newPassword);
  await anonymous('POST', '/api/auth/recover', { body, status: 400 });

  const revoked = await admin('POST', recoveryPath);
  const rotated = randomUUID() + randomUUID();
  await account('POST', '/api/auth/password', { body: { currentPassword: newPassword, newPassword: rotated }, status: 204 });
  await anonymous('POST', '/api/auth/recover', { body: { ...body, code: revoked.code }, status: 400 });

  const audit = (await admin('GET', '/api/audit')).filter(entry => entry.targetName === 'Kurtarma testi');
  for (const action of ['account_created', 'account_disabled', 'account_enabled', 'recovery_issued', 'recovery_used']) {
    assert.ok(audit.some(entry => entry.action === action));
  }
  for (const entry of audit) assert.deepEqual(Object.keys(entry).sort(), ['action', 'actorName', 'at', 'id', 'targetName']);
});

await step('Grup sahibi, üye doğrulaması ve sınav atamasının anlık kopyası', async () => {
  const name = `Grup ${fixture}`;
  const group = await instructor('POST', '/api/groups', { body: { name, studentEmails: [studentEmail] }, status: 201 });
  assert.deepEqual(group.students.map(member => member.email), [studentEmail]);
  assert.ok((await instructor('GET', '/api/groups')).some(candidate => candidate.id === group.id));
  assert.ok(!(await otherInstructor('GET', '/api/groups')).some(candidate => candidate.id === group.id));
  await admin('GET', '/api/groups', { status: 403 });
  await otherInstructor('PUT', `/api/groups/${group.id}/students`, { body: { studentEmails: [otherStudentEmail] }, status: 404 });
  await instructor('POST', '/api/groups', { body: { name, studentEmails: [] }, status: 409 });
  await instructor('PUT', `/api/groups/${group.id}/students`, { body: { studentEmails: [instructorEmail] }, status: 400 });

  const access = { ...examAccess(-60_000, 600_000, [studentEmail]), groupIds: [group.id] };
  const draft = await createExam('fixed', { published: false, access });
  assert.deepEqual(draft.studentEmails, [studentEmail]);
  const instructorTopics = await otherInstructor('POST', '/api/questions', {
    body: { prompt: 'Grup sahipliği kontrolü', topic: `Diğer ${fixture}`, difficulty: 'easy', options: ['Bir', 'İki'], correctIndex: 0 },
  });
  await otherInstructor('POST', '/api/exams', { body: {
    title: `Yabancı grup ${fixture}`, mode: 'fixed', durationMinutes: 2,
    topicQuotas: [{ topic: instructorTopics.topic, count: 1 }], published: false, ...access,
  }, status: 404 });
  await instructor('PUT', `/api/groups/${group.id}/students`, { body: { studentEmails: [otherStudentEmail] } });
  const unchanged = (await instructor('GET', '/api/exams')).find(exam => exam.id === draft.id);
  assert.deepEqual(unchanged.studentEmails, [studentEmail]);
  const updated = await instructor('PATCH', `/api/exams/${draft.id}/access`, { body: { ...access, studentEmails: [] } });
  assert.deepEqual(updated.studentEmails, [otherStudentEmail]);
});

await step('CSV dışa aktarımı sınav sahibine açık, formül metni güvenli', async () => {
  const topic = `Dışa aktarım ${fixture}`;
  await instructor('POST', '/api/questions', {
    body: { prompt: '=1+1', topic, difficulty: 'easy', options: ['Bir', 'İki'], correctIndex: 1 },
  });
  const exam = await instructor('POST', '/api/exams', {
    body: { title: `CSV ${fixture}`, mode: 'fixed', durationMinutes: 2, published: false,
      topicQuotas: [{ topic, count: 1 }] },
  });
  const path = `/api/exams/${exam.id}/report.csv`;
  const report = await instructor('GET', `/api/exams/${exam.id}/report`);
  assert.equal(report.questions[0].discrimination, null);
  assert.equal(report.questions[0].quality.code, 'single');
  assert.equal(report.assignedCount, 0);
  assert.equal(report.participationRate, null);
  assert.equal(report.absentCount, null);
  const csv = await instructor('GET', path);
  assert.match(csv, /"Ayırt edicilik"/);
  assert.match(csv, /"Soru değerlendirmesi"/);
  assert.ok(csv.includes(report.questions[0].quality.guidance));
  assert.ok(csv.includes(`"'=1+1"`));
  await otherInstructor('GET', path, { status: 404 });
  await admin('GET', path, { status: 403 });
  await anonymous('GET', path, { status: 401 });
});

await step('Hesap kapatma eşzamanlı girişlerden kalan çerezleri de iptal ediyor', async () => {
  const email = `suspend-race-${fixture}@exam-test.invalid`;
  const user = await admin('POST', '/api/users', {
    body: { email, role: 'student', name: 'Eşzamanlı hesap kontrolü', password }, status: 201,
  });
  const path = `/api/users/${user.id}/status`;
  const priorSession = client(peerUrl ?? baseUrl);
  await login(priorSession, email, 'student');

  const competingSessions = [client(), client(peerUrl ?? baseUrl), client()];
  const [disabled] = await Promise.all([
    admin('PATCH', path, { body: { disabled: true } }),
    ...competingSessions.map(actor => actor('POST', '/api/auth/login', {
      body: { email, password }, status: [200, 401],
    })),
  ]);
  assert.equal(disabled.disabled, true);
  for (const actor of [priorSession, ...competingSessions]) {
    await actor('GET', '/api/auth/me', { status: 401 });
  }

  await admin('PATCH', path, { body: { disabled: false } });
  for (const actor of [priorSession, ...competingSessions]) {
    await actor('GET', '/api/auth/me', { status: 401 });
  }
  await login(client(), email, 'student');
});

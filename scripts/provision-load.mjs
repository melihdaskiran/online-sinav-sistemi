import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { open, unlink } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const baseUrl = new URL(process.env.LOAD_BASE_URL || 'http://127.0.0.1:5000');
const filePath = process.env.LOAD_CREDENTIALS_FILE;
const adminEmail = process.env.LOAD_ADMIN_EMAIL;
const adminPassword = process.env.LOAD_ADMIN_PASSWORD;
const authMode = process.env.LOAD_AUTH_MODE || 'cold';
const count = Number(process.env.LOAD_VUS || 50);
const assignmentLimit = 100;

assert.ok(['http:', 'https:'].includes(baseUrl.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(baseUrl.hostname) &&
  !baseUrl.username && !baseUrl.password, 'LOAD_BASE_URL yalıtılmış yerel API adresi olmalı.');
assert.ok(adminEmail && adminPassword && filePath, 'LOAD_ADMIN_EMAIL, LOAD_ADMIN_PASSWORD ve LOAD_CREDENTIALS_FILE gerekiyor.');
assert.ok(authMode === 'cold' || authMode === 'warm', 'LOAD_AUTH_MODE cold veya warm olmalı.');
assert.ok(Number.isInteger(count) && count >= 1 && count <= 200, 'LOAD_VUS 1–200 arasında bir tam sayı olmalı.');

async function post(path, body, { cookie, status = 200 } = {}) {
  const response = await fetch(new URL(path, baseUrl), {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      Accept: 'application/json', 'Content-Type': 'application/json', 'X-Exam-Request': '1',
      ...(cookie && { Cookie: cookie }),
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
  assert.equal(response.status, status, `POST ${path}`);
  return response;
}

async function signIn(email, password, role) {
  const response = await post('/api/auth/login', { email, password });
  assert.equal((await response.json()).role, role);
  const cookie = response.headers.get('set-cookie')?.split(';', 1)[0];
  assert.ok(cookie && /^(?:online-exam-local|__Host-online-exam)=[A-Za-z0-9_-]+$/.test(cookie),
    'Yük testi için geçerli biçimde bir oturum çerezi gerekiyor.');
  return cookie;
}

async function createAccount(adminCookie, fixture, label, role) {
  const account = { email: `${label}-${fixture}@exam-test.invalid`, password: randomUUID() + randomUUID() };
  const created = await post('/api/users', { ...account, name: `Yük testi ${label}`, role }, { cookie: adminCookie, status: 201 });
  await created.arrayBuffer();
  return account;
}

async function publishExams(instructorCookie, fixture, students) {
  const topic = `Yük testi ${fixture}`;
  for (const [index, difficulty] of ['easy', 'medium', 'hard'].entries()) {
    const created = await post('/api/questions', {
      topic, difficulty, prompt: `Yük testi maddesi ${index + 1}`,
      options: ['Seçenek A', 'Seçenek B', 'Seçenek C', 'Seçenek D'], correctIndex: index,
    }, { cookie: instructorCookie });
    await created.arrayBuffer();
  }

  for (let start = 0; start < students.length; start += assignmentLimit) {
    const group = students.slice(start, start + assignmentLimit);
    const now = Date.now();
    const response = await post('/api/exams', {
      title: `Yük testi ${fixture} / ${start / assignmentLimit + 1}`,
      mode: 'fixed', durationMinutes: 10,
      topicQuotas: [{ topic, count: 3 }],
      opensAt: new Date(now - 60_000).toISOString(), closesAt: new Date(now + 3_600_000).toISOString(),
      studentEmails: group.map(({ email }) => email),
      published: true,
    }, { cookie: instructorCookie });
    const { id } = await response.json();
    assert.ok(typeof id === 'string' && id.length > 0, 'Yük testi sınavı oluşturulmalı.');
    for (const student of group) student.examId = id;
  }
}

async function provision() {
  const fixture = randomUUID();
  const adminCookie = await signIn(adminEmail, adminPassword, 'admin');
  const instructor = await createAccount(adminCookie, fixture, 'egitmen', 'instructor');
  const instructorCookie = await signIn(instructor.email, instructor.password, 'instructor');
  const students = [];
  for (let index = 0; index < count; index++) {
    students.push(await createAccount(adminCookie, fixture, `ogrenci-${index + 1}`, 'student'));
  }
  await publishExams(instructorCookie, fixture, students);
  if (authMode === 'cold') return students;

  const entries = [];
  for (const { email, password, examId } of students) {
    // Spread preparation below the local API's 120 requests/minute credential ceiling.
    const startedAt = Date.now();
    const cookie = await signIn(email, password, 'student');
    entries.push({ email, cookie, examId });
    if (entries.length < students.length) await delay(Math.max(0, 625 - (Date.now() - startedAt)));
  }
  return entries;
}

const file = await open(filePath, 'wx', 0o600);
try {
  const entries = await provision();
  await file.writeFile(JSON.stringify(entries) + '\n');
} catch (error) {
  await file.close();
  await unlink(filePath);
  throw error;
}
await file.close();
console.log(`${count} öğrenci ve ${Math.ceil(count / assignmentLimit)} sınav ${authMode} yük testi için hazır.`);

import { check, fail, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import execution from 'k6/execution';
import http from 'k6/http';
import { Rate, Trend } from 'k6/metrics';

// Each entry in LOAD_CREDENTIALS_FILE is { email, password, examId }.
// Prepare fresh published exams and assign the listed students before every run.
const baseUrl = (__ENV.LOAD_BASE_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');
const vuCount = Number(__ENV.LOAD_VUS || 50);
const latencyGoal = Number(__ENV.LOAD_P95_MS || 500);
const thinkSeconds = Number(__ENV.LOAD_THINK_SECONDS ?? 0.25);

if (!/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(baseUrl)) {
  throw new Error('LOAD_BASE_URL yalıtılmış yerel API adresi olmalı.');
}
if (!Number.isInteger(vuCount) || vuCount < 1 || vuCount > 200) {
  throw new Error('LOAD_VUS 1–200 arasında bir tam sayı olmalı.');
}
if (!Number.isInteger(latencyGoal) || latencyGoal < 1 || !Number.isFinite(thinkSeconds) || thinkSeconds < 0) {
  throw new Error('LOAD_P95_MS pozitif bir tam sayı ve LOAD_THINK_SECONDS sıfır veya üzerinde olmalı.');
}
if (!__ENV.LOAD_CREDENTIALS_FILE) throw new Error('LOAD_CREDENTIALS_FILE gerekiyor.');

const accounts = new SharedArray('sınava atanmış öğrenciler', () => {
  let entries;
  try {
    entries = JSON.parse(open(__ENV.LOAD_CREDENTIALS_FILE));
  } catch {
    throw new Error('Kimlik bilgileri dosyası bir JSON dizisi olarak okunamadı.');
  }
  if (!Array.isArray(entries) || entries.length < vuCount) {
    throw new Error('Her sanal kullanıcı için atanmış ayrı öğrenci gerekiyor.');
  }
  const selected = entries.slice(0, vuCount);
  const emails = new Set();
  for (const entry of selected) {
    if (typeof entry?.email !== 'string' || !entry.email.trim() || typeof entry.password !== 'string' ||
        !entry.password || typeof entry.examId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(entry.examId)) {
      throw new Error('Her kayıt email, password ve examId alanlarını içermeli.');
    }
    emails.add(entry.email.trim().toLowerCase());
  }
  if (emails.size !== vuCount) throw new Error('Öğrenci e-posta adresleri benzersiz olmalı.');
  return selected;
});

const completedAttempts = new Rate('exam_attempt_completed');
const latency = {
  login: new Trend('exam_login_duration', true),
  start: new Trend('exam_start_duration', true),
  answer: new Trend('exam_answer_duration', true),
  submit: new Trend('exam_submit_duration', true),
};

export const options = {
  maxRedirects: 0,
  scenarios: {
    single_attempt: { executor: 'per-vu-iterations', vus: vuCount, iterations: 1, maxDuration: '5m' },
  },
  thresholds: {
    http_req_duration: [`p(95)<${latencyGoal}`],
    http_req_failed: ['rate<0.01'],
    exam_attempt_completed: ['rate==1'],
    iterations: [`count>=${vuCount}`],
  },
};

function post(path, name, body) {
  const response = http.post(`${baseUrl}${path}`, body ? JSON.stringify(body) : null, {
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Exam-Request': '1' },
    tags: { name },
    timeout: '15s',
  });
  latency[name].add(response.timings.duration);
  if (!check(response, { [`${name} HTTP 200`]: (value) => value.status === 200 })) {
    fail(`${name} HTTP ${response.status}`);
  }
  try {
    return response.json();
  } catch {
    fail(`${name} geçerli JSON döndürmedi.`);
  }
}

export default function () {
  const vuId = execution.vu.idInTest;
  const account = accounts[vuId - 1];
  let completed = false;
  try {
    if (!account) fail('Bu VU için öğrenci kaydı bulunamadı.');
    const user = post('/api/auth/login', 'login', { email: account.email, password: account.password });
    if (user.role !== 'student') fail('Yük testi bir öğrenci hesabı gerektirir.');

    let session = post(`/api/exams/${account.examId}/sessions`, 'start');
    if (session.status !== 'active' || session.answeredCount !== 0 || !session.id ||
        !Number.isInteger(session.questionCount) || session.questionCount < 1 || session.questionCount > 60) {
      fail('Sınav katılıma açık ve bu kullanıcı için yeni bir oturum olmalı.');
    }
    const { id, questionCount } = session;
    for (let index = 0; index < questionCount; index++) {
      const question = session.currentQuestion;
      if (!question?.id || !Array.isArray(question.options) || question.options.length < 2) {
        fail('Sınav oturumu beklenen soruyu döndürmedi.');
      }
      if (thinkSeconds > 0) sleep(thinkSeconds);
      session = post(`/api/sessions/${id}/answers`, 'answer', {
        questionId: question.id,
        optionIndex: (vuId + index) % question.options.length,
        requestId: `load-${vuId}-${index}`,
      });
      if (session.answeredCount !== index + 1) fail('Cevap kaydı beklenen sırada ilerlemedi.');
    }

    const result = post(`/api/sessions/${id}/submit`, 'submit');
    completed = result.status === 'submitted' && result.answeredCount === questionCount && result.result === null;
    if (!completed) fail('Sınav teslimi tamamlanamadı.');
  } finally {
    completedAttempts.add(completed);
  }
}

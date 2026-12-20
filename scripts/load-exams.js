import { check, fail, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import execution from 'k6/execution';
import http from 'k6/http';
import { Counter, Rate, Trend } from 'k6/metrics';

// Cold: { email, password, examId }. Warm: { email, cookie, examId }.
// Use provision-load.mjs to prepare fresh local-only fixtures before each run.
const baseUrl = (__ENV.LOAD_BASE_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');
const authMode = __ENV.LOAD_AUTH_MODE || 'cold';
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
if (authMode !== 'cold' && authMode !== 'warm') throw new Error('LOAD_AUTH_MODE cold veya warm olmalı.');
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
  const cookies = new Set();
  for (const entry of selected) {
    if (typeof entry?.email !== 'string' || !entry.email.trim() || typeof entry.examId !== 'string' ||
        !/^[A-Za-z0-9_-]{1,100}$/.test(entry.examId)) {
      throw new Error('Her kayıt email ve examId alanlarını içermeli.');
    }
    if (authMode === 'cold' && (typeof entry.password !== 'string' || !entry.password)) {
      throw new Error('Cold senaryosunda her hesap için password gerekiyor.');
    }
    if (authMode === 'warm') {
      if (typeof entry.cookie !== 'string' || !/^(?:online-exam-local|__Host-online-exam)=[A-Za-z0-9_-]+$/.test(entry.cookie)) {
        throw new Error('Warm senaryosunda her hesap için geçerli biçimde bir oturum çerezi gerekiyor.');
      }
      cookies.add(entry.cookie);
    }
    emails.add(entry.email.trim().toLowerCase());
  }
  if (emails.size !== vuCount) throw new Error('Öğrenci e-posta adresleri benzersiz olmalı.');
  if (authMode === 'warm' && cookies.size !== vuCount) throw new Error('Oturum çerezleri benzersiz olmalı.');
  return selected;
});

const completedAttempts = new Rate('exam_attempt_completed');
const routeMetrics = Object.fromEntries(['login', 'start', 'draft', 'answer'].map((route) => [route, {
  latency: new Trend(`exam_${route}_duration`, true),
  failure: new Rate(`exam_${route}_failed`),
}]));
const loginOutcomes = Object.fromEntries([
  'ok', 'rate_limited', 'timeout', 'server_error', 'transport_error', 'other_http',
].map((outcome) => [outcome, new Counter(`exam_login_${outcome}`)]));
const requestTimeoutCode = 1050;

http.setResponseCallback(http.expectedStatuses(200));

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

export function setup() {
  if (authMode === 'cold') {
    Object.values(loginOutcomes).forEach((counter) => counter.add(0));
  }
}

function loginOutcome(response) {
  if (response.status === 200) return 'ok';
  if (response.status === 429) return 'rate_limited';
  if (response.status >= 500 && response.status < 600) return 'server_error';
  if (response.status === 0) return response.error_code === requestTimeoutCode ? 'timeout' : 'transport_error';
  return 'other_http';
}

function send(path, name, body, cookie) {
  const response = http.request(name === 'draft' ? 'PUT' : 'POST', `${baseUrl}${path}`, body ? JSON.stringify(body) : null, {
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Exam-Request': '1',
      ...(cookie && { Cookie: cookie }),
    },
    tags: { name, auth_mode: authMode },
    timeout: '15s',
  });
  routeMetrics[name].latency.add(response.timings.duration);
  routeMetrics[name].failure.add(response.status !== 200);
  if (name === 'login') loginOutcomes[loginOutcome(response)].add(1);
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
    if (authMode === 'cold') {
      const user = send('/api/auth/login', 'login', { email: account.email, password: account.password });
      if (user.role !== 'student') fail('Yük testi bir öğrenci hesabı gerektirir.');
    }
    const cookie = authMode === 'warm' ? account.cookie : undefined;

    let session = send(`/api/exams/${account.examId}/sessions`, 'start', undefined, cookie);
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
      const choice = { questionId: question.id, optionIndex: (vuId + index) % question.options.length };
      const draft = send(`/api/sessions/${id}/answer-draft`, 'draft', { ...choice, expectedVersion: 0 }, cookie);
      if (draft.answerDraft?.version !== 1 || draft.answerDraft?.questionId !== choice.questionId ||
          draft.answerDraft?.optionIndex !== choice.optionIndex || draft.answeredCount !== index) {
        fail('Seçim beklenen taslağa kaydedilemedi.');
      }
      session = send(`/api/sessions/${id}/answers`, 'answer', {
        ...choice, expectedVersion: draft.answerDraft.version,
        requestId: `load-${vuId}-${index}`,
      }, cookie);
      if (session.answeredCount !== index + 1) fail('Cevap kaydı beklenen sırada ilerlemedi.');
    }

    completed = session.status === 'submitted' && session.answeredCount === questionCount && session.result === null;
    if (!completed) fail('Sınav teslimi tamamlanamadı.');
  } finally {
    completedAttempts.add(completed);
  }
}

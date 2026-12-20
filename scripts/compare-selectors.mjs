import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';

const baseUrl = new URL(process.env.SIM_BASE_URL ?? 'http://127.0.0.1:5000');
const adminEmail = process.env.SIM_ADMIN_EMAIL?.trim().toLowerCase();
const adminPassword = process.env.SIM_ADMIN_PASSWORD;
assert.ok(adminEmail && adminPassword, 'SIM_ADMIN_EMAIL ve SIM_ADMIN_PASSWORD gerekiyor.');
assert.ok(['http:', 'https:'].includes(baseUrl.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(baseUrl.hostname),
  'SIM_BASE_URL yalıtılmış yerel API’yi göstermeli.');

const seed = process.env.SIM_SEED ?? '2027';
const cohortSize = Number(process.env.SIM_COHORT ?? 15);
assert.ok(Number.isInteger(cohortSize) && cohortSize >= 5 && cohortSize <= 100, 'SIM_COHORT 5–100 arasında olmalı.');

const fixture = randomUUID();
const testPassword = randomUUID() + randomUUID();
const topicNames = ['A', 'B', 'C'];
const topics = topicNames.map((topic) => `Simülasyon ${fixture} ${topic}`);
const levels = ['easy', 'medium', 'hard'];
const difficultyValue = { easy: -1, medium: 0, hard: 1 };
const abilities = [-2, -1, 0, 1, 2];
const questionsPerTopic = 3;
const questionsPerExam = topics.length * questionsPerTopic;

function apiClient() {
  let cookie;

  return async (method, path, { body, status = 200 } = {}) => {
    const response = await fetch(new URL(path, baseUrl), {
      method,
      headers: {
        Accept: 'application/json',
        'X-Exam-Request': '1',
        ...(cookie && { Cookie: cookie }),
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
    assert.equal(response.status, status, `${method} ${path}`);
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    if (status !== 204) return response.json();
  };
}

async function login(email, password, role) {
  const client = apiClient();
  const user = await client('POST', '/api/auth/login', { body: { email, password } });
  assert.equal(user.role, role);
  return client;
}

const admin = await login(adminEmail, adminPassword, 'admin');

async function createAccount(role, label) {
  const email = `${label}-${fixture}@exam-test.invalid`;
  await admin('POST', '/api/users', { body: { email, password: testPassword, role, name: label }, status: 201 });
  return email;
}

const instructorEmail = await createAccount('instructor', 'egitmen');
const instructor = await login(instructorEmail, testPassword, 'instructor');
const cohort = [];
for (let index = 0; index < cohortSize; index++) {
  const email = await createAccount('student', `ogrenci-${index + 1}`);
  cohort.push({ index, email, ability: abilities[index % abilities.length] });
}

const items = new Map();

async function addQuestions(variant) {
  for (const [topicIndex, topic] of topics.entries()) {
    for (const [levelIndex, difficulty] of levels.entries()) {
      const correctIndex = (topicIndex + levelIndex + variant) % 4;
      const body = {
        prompt: `${topicNames[topicIndex]} konusu, seviye ${levelIndex + 1}, simülasyon maddesi ${variant + 1}`,
        topic,
        difficulty,
        options: ['A seçeneği', 'B seçeneği', 'C seçeneği', 'D seçeneği'],
        correctIndex,
      };
      const item = await instructor('POST', '/api/questions', { body });
      assert.ok(item.id);
      items.set(item.id, { topicIndex, difficulty, correctIndex });
    }
  }
}

async function createExam(mode, label, participants = cohort) {
  const now = Date.now();
  const body = {
    title: `Seçici karşılaştırması ${fixture} ${label}`,
    mode,
    durationMinutes: 10,
    topicQuotas: topics.map((topic) => ({ topic, count: questionsPerTopic })),
    opensAt: new Date(now - 60_000).toISOString(),
    closesAt: new Date(now + 1_800_000).toISOString(),
    studentEmails: participants.map(({ email }) => email),
    published: true,
  };
  const exam = await instructor('POST', '/api/exams', { body });
  assert.equal(exam.mode, mode);
  assert.equal(exam.questionCount, questionsPerExam);
  return { ...exam, pool: new Map(items) };
}

// Freeze the same nine items for both selectors, then compare with a larger adaptive bank.
// Scripted cases run in their own exam so they do not influence the cohort statistics.
const cases = [
  { answers: 'DDDDDDDDD', expected: 'OZZZOOKKK' },
  { answers: 'YYYYYYYYY', expected: 'OKKKOOZZZ' },
  { answers: 'DYYDDYYDD', expected: 'OZOKOZZKK' },
];
await addQuestions(0);
const fixed = await createExam('fixed', 'Sabit');
const adaptiveLimited = await createExam('adaptive', 'Adaptif, aynı havuz');
const scenarios = await createExam('adaptive', 'Cevap örüntüleri', cohort.slice(0, cases.length));
await addQuestions(1);
await addQuestions(2);
const adaptive = await createExam('adaptive', 'Adaptif, geniş havuz');
const experiments = { fixed, adaptiveLimited, adaptive };

function simulatedAnswer(participant, item, occurrence) {
  const key = JSON.stringify([seed, participant.index, item.topicIndex, item.difficulty, occurrence]);
  const uniform = createHash('sha256').update(key).digest().readUInt32BE(0) / 2 ** 32;
  const probability = 1 / (1 + Math.exp(difficultyValue[item.difficulty] - participant.ability));
  return uniform < probability;
}

async function attempt(student, participant, exam, pattern) {
  let session = await student('POST', `/api/exams/${exam.id}/sessions`);
  assert.equal(session.status, 'active');
  assert.equal(session.answeredCount, 0);
  const topicCounts = topics.map(() => 0);
  const levelCounts = Object.fromEntries(levels.map((level) => [level, 0]));
  const occurrences = new Map();
  const remaining = new Map(exam.pool);
  const selected = [];
  const selectionSteps = [];
  let target = 0;
  let correctCount = 0;
  let totalDistance = 0;
  for (let index = 0; index < questionsPerExam; index++) {
    const questionId = session.currentQuestion?.id;
    const item = remaining.get(questionId);
    assert.ok(item, 'Her soru sınavın kendi havuzundan ve yalnızca bir kez seçilmeli.');
    assert.equal(item.topicIndex, index % topics.length, 'Konu sırası kotalara uygun ilerlemeli.');
    assert.equal(session.currentQuestion.topic, topics[item.topicIndex]);
    const level = difficultyValue[item.difficulty];
    if (exam.mode === 'adaptive') {
      const distances = [...remaining.values()]
        .filter((candidate) => candidate.topicIndex === item.topicIndex)
        .map((candidate) => Math.abs(difficultyValue[candidate.difficulty] - target));
      assert.equal(Math.abs(level - target), Math.min(...distances),
        `${index + 1}. adımda hedefe en yakın kullanılmamış soru seçilmeli.`);
    }
    remaining.delete(questionId);
    selected.push(questionId);
    topicCounts[item.topicIndex]++;
    levelCounts[item.difficulty]++;
    const itemKey = `${item.topicIndex}-${item.difficulty}`;
    const occurrence = (occurrences.get(itemKey) ?? 0) + 1;
    occurrences.set(itemKey, occurrence);
    const correct = pattern ? pattern[index] === 'D' : simulatedAnswer(participant, item, occurrence);
    if (exam.mode === 'adaptive') {
      selectionSteps.push({
        position: index + 1,
        topic: topics[item.topicIndex],
        targetDifficulty: levels[target + 1],
        selectedDifficulty: item.difficulty,
        correct,
      });
      target = Math.max(-1, Math.min(1, level + (correct ? 1 : -1)));
    }
    correctCount += Number(correct);
    totalDistance += Math.abs(level - participant.ability);
    const optionIndex = correct ? item.correctIndex : (item.correctIndex + 1) % session.currentQuestion.options.length;
    session = await student('POST', `/api/sessions/${session.id}/answers`, {
      body: { questionId, optionIndex, requestId: randomUUID() },
    });
    assert.equal(session.answeredCount, index + 1);
    assert.equal(session.status, index + 1 === questionsPerExam ? 'submitted' : 'active');
  }
  assert.deepEqual(topicCounts, topics.map(() => questionsPerTopic));
  assert.equal(session.currentQuestion, null);
  assert.equal(session.result, null);
  return { id: session.id, ability: participant.ability, levelCounts, correctCount, totalDistance, selected, selectionSteps };
}

const isFallback = (step) => step.targetDifficulty !== step.selectedDifficulty;
const symbol = (difficulty) => 'KOZ'[levels.indexOf(difficulty)];

function summarizeTrace(steps) {
  return {
    topics: steps.map((step) => topicNames[topics.indexOf(step.topic)]).join(''),
    answers: steps.map((step) => step.correct ? 'D' : 'Y').join(''),
    targets: steps.map((step) => symbol(step.targetDifficulty)).join(''),
    levels: steps.map((step) => symbol(step.selectedDifficulty)).join(''),
    fallbackSteps: steps.filter(isFallback).map((step) => step.position),
  };
}

async function verifiedReport(exam, attempts) {
  const report = await instructor('GET', `/api/exams/${exam.id}/report`);
  assert.equal(report.mode, exam.mode);
  assert.equal(report.assignedCount, attempts.length);
  assert.equal(report.participationRate, 1);
  assert.equal(report.absentCount, 0);
  assert.equal(report.attemptCount, attempts.length);
  assert.equal(report.completedCount, attempts.length);
  assert.deepEqual(new Set(report.questions.map(({ id }) => id)), new Set(exam.pool.keys()));
  const results = new Map(report.attempts.map((result) => [result.id, result]));
  for (const attempt of attempts) {
    const result = results.get(attempt.id);
    assert.ok(result, 'Tamamlanan oturum eğitmen raporuna yansımalı.');
    assert.equal(result.score, Number((attempt.correctCount * 100 / questionsPerExam).toFixed(2)));
    assert.deepEqual(result.selectionSteps, attempt.selectionSteps,
      'Eğitmen raporundaki zorluk dizisi öğrenciye sunulan sorular ve cevaplarla eşleşmeli.');
  }
  return report;
}

const records = Object.fromEntries(Object.keys(experiments).map((name) => [name, []]));
const scenarioAttempts = [];
for (const participant of cohort) {
  const student = await login(participant.email, testPassword, 'student');
  for (const [name, exam] of Object.entries(experiments)) {
    records[name].push(await attempt(student, participant, exam));
  }
  const scenario = cases[participant.index];
  if (scenario) {
    const record = await attempt(student, participant, scenarios, scenario.answers);
    assert.equal(summarizeTrace(record.selectionSteps).levels, scenario.expected,
      `Beklenmeyen zorluk dizisi (${scenario.answers})`);
    scenarioAttempts.push(record);
  }
}
await verifiedReport(scenarios, scenarioAttempts);
for (const attempt of records.fixed) {
  assert.deepEqual(attempt.selected, records.fixed[0].selected, 'Sabit sınavın sırası cevaplara göre değişmemeli.');
}

const round = (value) => Number(value.toFixed(4));

function summarize(attempts) {
  const difficultyCounts = Object.fromEntries(levels.map((level) => [
    level, attempts.reduce((count, record) => count + record.levelCounts[level], 0),
  ]));
  const totalAnswers = attempts.length * questionsPerExam;
  const correct = attempts.reduce((count, record) => count + record.correctCount, 0);
  const distance = attempts.reduce((sum, record) => sum + record.totalDistance, 0);
  return {
    participants: attempts.length,
    difficultyCounts,
    meanSelectedDifficulty: round((difficultyCounts.hard - difficultyCounts.easy) / totalAnswers),
    meanAbsoluteDifficultyDistance: round(distance / totalAnswers),
    correctRate: round(correct / totalAnswers),
  };
}

const summary = {
  seed, cohortSize, questionsPerAttempt: questionsPerExam, questionsPerTopic,
  scenarioChecks: {
    poolSize: scenarios.pool.size,
    legend: 'D doğru, Y yanlış, K kolay, O orta, Z zor. Alternatif seçim adımları 1’den başlar.',
    traces: scenarioAttempts.map((record) => summarizeTrace(record.selectionSteps)),
  },
  modes: {},
};
for (const [name, exam] of Object.entries(experiments)) {
  const attempts = records[name];
  const report = await verifiedReport(exam, attempts);
  const overall = summarize(attempts);
  assert.ok(Math.abs(report.mean - overall.correctRate * 100) < 0.04, 'Simülasyon ve API notları tutarlı olmalı.');
  const selectedItems = report.questions.filter((question) => question.answeredCount > 0);
  if (exam.mode === 'fixed') {
    for (const question of selectedItems) {
      assert.equal(question.discriminationSampleSize, cohortSize);
      assert.ok(question.discrimination === null || Math.abs(question.discrimination) <= 1);
      if (cohortSize < 20) assert.equal(question.discrimination, null);
    }
  } else {
    assert.ok(report.questions.every((question) => question.discrimination === null && question.discriminationSampleSize === null));
  }
  summary.modes[name] = {
    poolSize: exam.pool.size,
    overall,
    byAbility: abilities.map((ability) => ({ ability, ...summarize(attempts.filter((entry) => entry.ability === ability)) })),
    allAttemptsMetTopicQuotas: true,
    allAttemptsWithoutRepeats: true,
    fallbackCount: attempts.reduce((count, record) => count + record.selectionSteps.filter(isFallback).length, 0),
    itemsWithDiscrimination: selectedItems.filter((question) => question.discrimination !== null).length,
  };
}
console.log(JSON.stringify(summary, null, 2));

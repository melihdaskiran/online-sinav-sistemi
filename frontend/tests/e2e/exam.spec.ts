import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test as base, type APIRequest, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";

const examHeaders = { "X-Exam-Request": "1" };
const options = ["Birinci seçenek", "İkinci seçenek", "Üçüncü seçenek", "Dördüncü seçenek"];

type Credentials = { email: string; password: string };
type Session = {
  id: string;
  status: string;
  result: unknown;
  answeredCount: number;
  currentQuestion: { id: string; prompt: string; topic: string } | null;
  answerDraft?: { questionId: string; optionIndex: number; version: number };
};

async function json<T>(response: APIResponse, status = 200): Promise<T> {
  expect(response.status(), `${new URL(response.url()).pathname} durum kodu`).toBe(status);
  return response.json();
}

async function loginApi(request: APIRequestContext, credentials: Credentials, role: string) {
  const user = await json<{ role: string }>(await request.post("/api/auth/login", { headers: examHeaders, data: credentials }));
  expect(user.role).toBe(role);
}

// Reuse only the setup account. Each test still gets new users and browser cookies.
const test = base.extend<{}, { adminApi: APIRequestContext }>({
  adminApi: [async ({ playwright }, use, worker) => {
    const email = process.env.TEST_ADMIN_EMAIL ?? process.env.SMOKE_ADMIN_EMAIL;
    const password = process.env.TEST_ADMIN_PASSWORD ?? process.env.SMOKE_ADMIN_PASSWORD;
    if (!email || !password) throw new Error("Yalıtılmış veritabanı için TEST_ADMIN_EMAIL ve TEST_ADMIN_PASSWORD gerekiyor.");
    const admin = await playwright.request.newContext({ baseURL: worker.project.use.baseURL });
    try {
      await loginApi(admin, { email, password }, "admin");
      await use(admin);
    } finally {
      await admin.dispose();
    }
  }, { scope: "worker" }],
});

async function createAccounts(request: APIRequestContext) {
  const runId = randomUUID().slice(0, 8);
  async function create(role: "student" | "instructor"): Promise<Credentials> {
    const credentials = { email: `${role}-${runId}@exam-test.invalid`, password: randomUUID() };
    await json(await request.post("/api/users", {
      headers: examHeaders,
      data: { ...credentials, role, name: `Tarayıcı testi ${runId}` },
    }), 201);
    return credentials;
  }

  return { runId, instructor: await create("instructor"), student: await create("student") };
}

async function loginPage(page: Page, credentials: Credentials) {
  await page.goto("/");
  await page.getByLabel("E-posta adresi", { exact: true }).fill(credentials.email);
  await page.getByLabel("Parola", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Oturum aç", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Panel menüsü" })).toBeVisible();
}

function examData(title: string, email: string, topicQuota: { topic?: string; topicId?: string; count: number }) {
  const now = Date.now();
  return {
    title, mode: "fixed", durationMinutes: 5, topicQuotas: [topicQuota], published: true,
    opensAt: new Date(now - 60_000).toISOString(), closesAt: new Date(now + 10 * 60_000).toISOString(),
    studentEmails: [email],
  };
}

function istanbulDateInput(instant: string) {
  const local = new Date(Date.parse(instant) + 3 * 60 * 60_000);
  return local.toISOString().slice(0, 16);
}

async function createStudentExam(request: APIRequest, baseURL: string | undefined, instructor: Credentials, student: Credentials, title: string, prompts: string[]) {
  const api = await request.newContext({ baseURL });
  try {
    await loginApi(api, instructor, "instructor");
    for (const [index, prompt] of prompts.entries()) {
      await json(await api.post("/api/questions", {
        headers: examHeaders,
        data: { topic: title, prompt, difficulty: index === 0 ? "easy" : "medium", options, correctIndex: 0 },
      }));
    }
    return await json<{ id: string }>(await api.post("/api/exams", {
      headers: examHeaders, data: examData(title, student.email, { topic: title, count: prompts.length }),
    }));
  } finally {
    await api.dispose();
  }
}

test("Öğrenci bağlantı hatası ve yenileme sonrasında aynı sınavı klavyeyle eksiksiz teslim eder", async ({ page, playwright, adminApi, baseURL }) => {
  const { runId, instructor, student } = await createAccounts(adminApi);
  const title = `Bağlantı kontrolü ${runId}`;
  const prompts = [`${runId} numaralı birinci soru?`, `${runId} numaralı ikinci soru?`];
  await createStudentExam(playwright.request, baseURL, instructor, student, title, prompts);

  await loginPage(page, student);
  await page.getByRole("button", { name: `${title}: Sınava gir`, exact: true }).press("Enter");
  const legend = page.locator("legend");
  await expect(legend).toBeFocused();
  const firstPrompt = await legend.innerText();
  expect(prompts).toContain(firstPrompt);
  const nextPrompt = firstPrompt === prompts[0] ? prompts[1] : prompts[0];

  const answerUrl = /\/api\/sessions\/[^/]+\/answers$/;
  let persistedStatus: number | undefined;
  await page.route(answerUrl, async (route) => {
    const serverResponse = await route.fetch();
    persistedStatus = serverResponse.status();
    // The database commits the answer. Only delivery of its response to the page is interrupted.
    await route.abort("connectionreset");
    await serverResponse.dispose();
  }, { times: 1 });

  const firstOption = page.getByRole("radio", { name: options[0], exact: true });
  await page.keyboard.press("Tab");
  await expect(firstOption).toBeFocused();
  await page.keyboard.press("Space");
  await expect(firstOption).toBeChecked();
  const sent = page.waitForRequest((candidate) => candidate.method() === "POST" && answerUrl.test(candidate.url()));
  await page.getByRole("button", { name: "Kaydet ve ilerle", exact: true }).press("Enter");
  const answer = await sent;
  await expect(legend).toHaveText(nextPrompt);
  expect(persistedStatus).toBe(200);
  await expect(legend).toBeFocused();

  const replay = await json<Session>(await page.request.post(answer.url(), { headers: examHeaders, data: answer.postDataJSON() }));
  expect(replay.answeredCount).toBe(1);
  expect(replay.currentQuestion?.prompt).toBe(nextPrompt);
  await page.reload();
  await expect(legend).toHaveText(nextPrompt);
  await expect(legend).toBeFocused();
  await expect(page.getByRole("progressbar", { name: "Sınav ilerlemesi" })).toHaveAttribute("value", "1");

  await page.keyboard.press("Tab");
  await expect(firstOption).toBeFocused();
  await page.keyboard.press("Space");
  const answersUrl = `/api/sessions/${replay.id}/answers`;
  let finalAnswer: unknown;
  await page.route(`**${answersUrl}`, async (route) => {
    finalAnswer = route.request().postDataJSON();
    expect((await route.fetch()).status()).toBe(200);
    await route.abort("failed");
  }, { times: 1 });
  await page.getByRole("button", { name: "Kaydet ve teslim et", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Sınav tamamlandı" })).toBeFocused();
  expect(finalAnswer).toBeDefined();
  const submitted = await json<Session>(await page.request.get(`/api/sessions/${replay.id}`));
  expect(submitted).toMatchObject({ status: "submitted", answeredCount: 2, result: null });
  expect(await json<Session>(await page.request.post(answersUrl, {
    headers: examHeaders, data: finalAnswer,
  }))).toEqual(submitted);
});

test("Öğrenci klavyeyle seçtiği taslağı sayfa yenilendiğinde görür ve yanıtı bir kez kesinleştirir", async ({ page, playwright, adminApi, baseURL }) => {
  const { runId, instructor, student } = await createAccounts(adminApi);
  const title = `Taslak kontrolü ${runId}`;
  const prompts = [`${runId} numaralı birinci soru?`, `${runId} numaralı ikinci soru?`];
  const exam = await createStudentExam(playwright.request, baseURL, instructor, student, title, prompts);

  await loginPage(page, student);
  const launched = page.waitForResponse(response =>
    response.request().method() === "POST" && new URL(response.url()).pathname === `/api/exams/${exam.id}/sessions`);
  await page.getByRole("button", { name: `${title}: Sınava gir`, exact: true }).press("Enter");
  const started = await launched;
  expect(started.status()).toBe(200);
  const { id, currentQuestion: question }: Session = await started.json();
  if (!question) throw new Error("Başlatılan sınav için soru bekleniyordu.");
  expect(prompts).toContain(question.prompt);
  const nextPrompt = question.prompt === prompts[0] ? prompts[1] : prompts[0];
  const sessionUrl = `/api/sessions/${id}`;
  const legend = page.locator("legend");
  const progress = page.getByRole("progressbar", { name: "Sınav ilerlemesi" });
  const firstOption = page.getByRole("radio", { name: options[0], exact: true });
  const secondOption = page.getByRole("radio", { name: options[1], exact: true });
  const savedStatus = page.getByRole("status").filter({ hasText: "Taslak kaydedildi." });

  await expect(legend).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(firstOption).toBeFocused();
  await page.keyboard.press("Space");
  await expect(savedStatus).toBeVisible();
  const first = await json<Session>(await page.request.get(sessionUrl));
  expect(first).toMatchObject({
    currentQuestion: { id: question.id }, answeredCount: 0, answerDraft: { questionId: question.id, optionIndex: 0 },
  });

  const staleTab = await page.context().newPage();
  await staleTab.goto("/");
  await staleTab.getByRole("button", { name: `${title}: Sınava devam et`, exact: true }).click();
  await expect(staleTab.getByRole("radio", { name: options[0], exact: true })).toBeChecked();

  await page.reload();
  await expect(legend).toHaveText(question.prompt);
  await expect(legend).toBeFocused();
  await expect(firstOption).toBeChecked();
  await expect(progress).toHaveAttribute("value", "0");
  await page.keyboard.press("Tab");
  await expect(firstOption).toBeFocused();
  const draftChanged = page.waitForResponse(response => response.request().method() === "PUT" &&
    new URL(response.url()).pathname === `${sessionUrl}/answer-draft` && response.request().postDataJSON().optionIndex === 1);
  await page.keyboard.press("ArrowDown");
  await expect(secondOption).toBeFocused();
  await expect(secondOption).toBeChecked();
  expect((await draftChanged).status()).toBe(200);
  await expect(savedStatus).toBeVisible();
  const changed = await json<Session>(await page.request.get(sessionUrl));
  expect(changed).toMatchObject({
    currentQuestion: { id: question.id }, answeredCount: 0, answerDraft: { questionId: question.id, optionIndex: 1 },
  });
  expect(changed.answerDraft!.version).toBeGreaterThan(first.answerDraft!.version);

  const conflict = staleTab.waitForResponse(response => response.request().method() === "PUT" &&
    new URL(response.url()).pathname === `${sessionUrl}/answer-draft`);
  await staleTab.getByRole("radio", { name: options[2], exact: true }).click();
  expect((await conflict).status()).toBe(409);
  await expect(staleTab.getByRole("status").filter({ hasText: "Güncel seçim gösteriliyor." })).toBeVisible();
  await expect(staleTab.getByRole("radio", { name: options[1], exact: true })).toBeChecked();
  expect((await json<Session>(await staleTab.request.get(sessionUrl))).answerDraft).toEqual(changed.answerDraft);
  await staleTab.close();

  await page.reload();
  await expect(legend).toHaveText(question.prompt);
  await expect(secondOption).toBeChecked();
  await expect(progress).toHaveAttribute("value", "0");
  const confirmed = page.waitForResponse(response =>
    response.request().method() === "POST" && new URL(response.url()).pathname === `${sessionUrl}/answers`);
  await page.getByRole("button", { name: "Kaydet ve ilerle", exact: true }).press("Enter");
  const confirmation = await confirmed;
  expect(confirmation.status()).toBe(200);
  const answer = confirmation.request().postDataJSON();
  expect(answer).toMatchObject({ questionId: question.id, optionIndex: 1 });
  await expect(progress).toHaveAttribute("value", "1");
  await expect(legend).toHaveText(nextPrompt);
  await expect(legend).toBeFocused();

  const replay = await json<Session>(await page.request.post(`${sessionUrl}/answers`, { headers: examHeaders, data: answer }));
  expect(replay.answeredCount).toBe(1);
  expect(replay.currentQuestion?.prompt).toBe(nextPrompt);
  expect(replay.answerDraft).toBeUndefined();

  await page.getByRole("button", { name: "Sınavı bitir…", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Sınavı erken bitir?", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Sınavı gönder", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Sınav tamamlandı", exact: true })).toBeFocused();
  expect(await json<Session>(await page.request.get(sessionUrl))).toMatchObject({
    status: "submitted", answeredCount: 1, result: null,
  });
});

test("Eğitmen ders ve konu açar, soruyu düzenleyip arşivler ve mevcut sınav sorusu korunur", async ({ page, adminApi, playwright, baseURL }) => {
  const { runId, instructor, student } = await createAccounts(adminApi);
  const courseName = `Algoritma ${runId}`;
  const topicName = `Sıralama ${runId}`;
  const originalPrompt = `Sıralama sorusu ${runId}?`;
  const updatedPrompt = `Güncel sıralama sorusu ${runId}?`;

  await loginPage(page, instructor);
  const menu = page.getByRole("navigation", { name: "Panel menüsü" });
  await menu.getByRole("button", { name: "Dersler ve konular", exact: true }).click();
  await page.getByLabel("Ders adı", { exact: true }).fill(courseName);
  await page.getByRole("button", { name: "Ders ekle", exact: true }).click();
  const course = page.getByRole("region", { name: courseName, exact: true });
  await course.getByLabel("Konu adı", { exact: true }).fill(topicName);
  await course.getByRole("button", { name: "Konuyu ekle", exact: true }).click();
  await expect(course.getByText(topicName, { exact: true })).toBeVisible();
  const courses = await json<{ name: string; topics: { id: string; name: string }[] }[]>(await page.request.get("/api/courses"));
  const topicId = courses.find(({ name }) => name === courseName)?.topics.find(({ name }) => name === topicName)?.id;
  expect(topicId).toBeTruthy();

  await menu.getByRole("button", { name: "Soru bankası", exact: true }).click();
  const prompt = page.getByRole("textbox", { name: "Soru metni", exact: true });
  const topicSelect = page.getByRole("combobox", { name: "Konu seçimi", exact: true });
  await prompt.fill(originalPrompt);
  await topicSelect.selectOption({ label: `${courseName} · ${topicName}` });
  for (const [index, letter] of ["A", "B", "C", "D"].entries()) {
    await page.getByLabel(`${letter} seçeneği`, { exact: true }).fill(options[index]);
  }
  await page.getByRole("button", { name: "Soruyu ekle", exact: true }).click();
  const formEdit = page.getByRole("button", { name: `${originalPrompt}: Soruyu düzenle`, exact: true });
  await expect(formEdit).toBeVisible();
  await page.getByRole("searchbox", { name: "Soru ara" }).fill("siralama");
  await page.getByRole("combobox", { name: "Ders veya konu", exact: true }).selectOption(`topic:${topicId}`);
  await expect(formEdit).toBeVisible();
  await page.getByRole("combobox", { name: "Zorluk filtresi", exact: true }).selectOption("hard");
  await expect(page.getByText("Bu filtrelere uyan soru bulunamadı.")).toBeVisible();
  await page.getByRole("button", { name: "Filtreleri temizle", exact: true }).click();
  await expect(page.getByRole("searchbox", { name: "Soru ara" })).toBeFocused();
  await expect(formEdit).toBeVisible();

  const groupName = `Atama grubu ${runId}`;
  await json(await page.request.post("/api/groups", {
    headers: examHeaders, data: { name: groupName, studentEmails: [student.email] },
  }), 201);
  await menu.getByRole("button", { name: "Sınavlar", exact: true }).click();
  const existingExamData = examData(`Mevcut sınav ${runId}`, student.email, { topicId, count: 1 });
  await page.getByLabel("Sınav adı", { exact: true }).fill(existingExamData.title);
  await topicSelect.selectOption({ label: `${courseName} · ${topicName}` });
  await page.getByLabel("Açılış zamanı", { exact: true }).fill(istanbulDateInput(existingExamData.opensAt));
  await page.getByLabel("Kapanış zamanı", { exact: true }).fill(istanbulDateInput(existingExamData.closesAt));
  await page.getByRole("searchbox", { name: "Öğrenci ara" }).fill(student.email);
  const selectMatches = page.getByRole("button", { name: "Eşleşenleri seç (1)", exact: true });
  await selectMatches.click();
  await page.getByRole("list", { name: "Gruplarınızdaki öğrenciler" })
    .getByRole("checkbox", { name: new RegExp(runId) }).uncheck();
  await selectMatches.click();
  await page.getByRole("button", { name: "Eşleşen seçimleri kaldır", exact: true }).click();
  await expect(page.getByText("0 / 200 öğrenci seçildi", { exact: true })).toBeVisible();
  await selectMatches.click();
  await page.getByRole("checkbox", { name: new RegExp(groupName) }).check();
  await page.getByLabel("Öğrenci e-posta adresleri").fill(student.email.toUpperCase());
  await expect(page.getByText("1 / 200 öğrenci seçildi", { exact: true })).toBeVisible();
  const created = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/exams" && response.request().method() === "POST");
  await page.getByRole("button", { name: "Sınav oluştur", exact: true }).click();
  const examResponse = await created;
  expect(examResponse.status()).toBe(200);
  const existingExam: { id: string; topicQuotas: unknown; studentEmails: string[] } = await examResponse.json();
  expect(existingExam.topicQuotas).toMatchObject([{ topicId, count: 1 }]);
  expect(existingExam.studentEmails).toEqual([student.email]);
  await expect(page.getByText("0 / 200 öğrenci seçildi", { exact: true })).toBeVisible();
  const editAccess = page.getByRole("button", { name: `${existingExamData.title}: Katılımı düzenle`, exact: true });
  await editAccess.click();
  const accessEditor = page.getByRole("dialog", { name: "Katılımı düzenle" });
  await expect(accessEditor.getByRole("heading", { name: "Katılımı düzenle" })).toBeFocused();
  await expect(accessEditor.getByText("1 / 200 öğrenci seçildi", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(accessEditor).toHaveCount(0);
  await expect(editAccess).toBeFocused();
  const published = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/exams/${existingExam.id}/publication` &&
    response.request().method() === "PATCH");
  await page.getByRole("button", { name: `${existingExamData.title} sınavını yayımla`, exact: true }).click();
  expect((await published).status()).toBe(200);

  await menu.getByRole("button", { name: "Dersler ve konular", exact: true }).click();
  await course.getByRole("button", { name: `${topicName}: Konuyu yeniden adlandır`, exact: true }).click();
  const renamedTopic = `Arama ve sıralama ${runId}`;
  await course.getByLabel("Konu adı", { exact: true }).fill(renamedTopic);
  await course.getByRole("button", { name: "Adı kaydet", exact: true }).click();
  await expect(course.getByText(renamedTopic, { exact: true })).toBeVisible();
  await course.getByRole("button", { name: "Dersi yeniden adlandır", exact: true }).click();
  const renamedCourse = `Algoritma ve veri yapısı ${runId}`;
  await course.getByLabel("Ders adı", { exact: true }).fill(renamedCourse);
  await course.getByRole("button", { name: "Adı kaydet", exact: true }).click();
  await expect(page.getByRole("region", { name: renamedCourse, exact: true })).toBeVisible();

  await menu.getByRole("button", { name: "Soru bankası", exact: true }).click();
  await formEdit.click();
  await expect(prompt).toBeFocused();
  await expect(topicSelect).toHaveValue(topicId ?? "");
  await prompt.fill(updatedPrompt);
  await page.getByRole("combobox", { name: "Doğru seçenek", exact: true }).selectOption({ label: "B" });
  await page.getByRole("button", { name: "Değişiklikleri kaydet", exact: true }).click();
  const archive = page.getByRole("button", { name: `${updatedPrompt}: Arşivle`, exact: true });
  await archive.click();
  const restore = page.getByRole("button", { name: `${updatedPrompt}: Arşivden çıkar`, exact: true });
  await expect(restore).toBeVisible();
  const archiveFilter = page.getByRole("combobox", { name: "Arşiv durumu", exact: true });
  await archiveFilter.selectOption("active");
  await expect(restore).toHaveCount(0);
  await archiveFilter.selectOption("archived");
  await expect(restore).toBeVisible();
  const withoutActiveQuestion = await page.request.post("/api/exams", {
    headers: examHeaders, data: examData(`Arşiv kontrolü ${runId}`, student.email, { topicId, count: 1 }),
  });
  expect(withoutActiveQuestion.status()).toBe(400);

  const studentApi = await playwright.request.newContext({ baseURL });
  try {
    await loginApi(studentApi, student, "student");
    const session = await json<Session>(await studentApi.post(`/api/exams/${existingExam.id}/sessions`, { headers: examHeaders }));
    expect(session.currentQuestion).toMatchObject({ prompt: originalPrompt, topic: topicName });
    expect((await studentApi.post(`/api/sessions/${session.id}/events`, {
      headers: examHeaders,
      data: { eventId: randomUUID(), type: "tab_hidden" },
    })).status()).toBe(204);
    await json(await studentApi.post(`/api/sessions/${session.id}/answers`, {
      headers: examHeaders,
      data: { questionId: session.currentQuestion?.id, optionIndex: 0, requestId: randomUUID() },
    }));
    await json(await studentApi.post(`/api/sessions/${session.id}/submit`, { headers: examHeaders }));
    const report = await json<{ mean: number }>(await page.request.get(`/api/exams/${existingExam.id}/report`));
    expect(report.mean).toBe(100);
  } finally {
    await studentApi.dispose();
  }

  await restore.click();
  await archiveFilter.selectOption("active");
  await expect(archive).toBeVisible();
  await page.reload();
  await menu.getByRole("button", { name: "Soru bankası", exact: true }).click();
  await expect(archive).toBeVisible();

  await menu.getByRole("button", { name: "Raporlar", exact: true }).click();
  await page.getByRole("combobox", { name: "Sınav", exact: true }).selectOption(existingExam.id);
  const chart = page.getByRole("img", { name: "Puan aralıklarına göre öğrenci sayısı", exact: true });
  await expect(chart.locator("svg")).toBeVisible();
  const highestBucket = page.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: "80–100", exact: true }),
  });
  await expect(highestBucket.getByRole("cell", { name: "1", exact: true })).toBeVisible();

  const stats = page.getByRole("table", { name: "Soru istatistikleri", exact: true });
  const questionRow = stats.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: originalPrompt, exact: true }),
  });
  await expect(questionRow.getByRole("cell", { name: "%100", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Soru kalitesi" })).toBeVisible();
  await expect(questionRow.getByText("Tek soru", { exact: true })).toBeVisible();
  await page.getByText("Ayırt edicilik nasıl yorumlanır?", { exact: true }).click();
  await expect(page.getByText(/20 tam oturum/).first()).toBeVisible();
  await expect(questionRow.locator(".report-question-label").first()).toBeHidden();
  await page.setViewportSize({ width: 320, height: 820 });
  await expect(questionRow.getByText("Doğru yanıt", { exact: true })).toBeVisible();
  await expect(questionRow.getByRole("cell", { name: "%100", exact: true })).toBeVisible();
  expect(await stats.evaluate(table => table.scrollWidth === table.clientWidth)).toBe(true);

  const csvDownload = page.waitForEvent("download");
  await page.getByRole("link", { name: "CSV indir", exact: true }).click();
  const csv = await csvDownload;
  expect(csv.suggestedFilename()).toBe("sinav-raporu.csv");
  const csvText = await readFile(await csv.path(), "utf8");
  expect(csvText).toContain(originalPrompt);
  expect(csvText).toContain("Puan dağılımı");
  expect(csvText).toContain('"Tek soru"');
  expect(csvText).toContain('"Katılım oranı","1"');

  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "PDF indir", exact: true }).click();
  const pdf = await downloaded;
  expect(pdf.suggestedFilename()).toBe("sinav-raporu.pdf");
  const bytes = await readFile(await pdf.path());
  expect(bytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  expect(bytes.length).toBeGreaterThan(1000);

  const exportActions = page.locator(".report-export-actions");
  await expect(exportActions).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(exportActions).toBeHidden();
  await expect(page.locator(".sidebar")).toBeHidden();
  await expect(page.getByRole("heading", { name: `${existingExamData.title} · Sınav raporu`, exact: true })).toBeVisible();
  await expect(stats.getByRole("columnheader", { name: "Doğru yanıt", exact: true })).toBeVisible();
  await expect(questionRow.locator(".report-question-label").first()).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  await page.setViewportSize({ width: 390, height: 844 });
  await menu.getByRole("button", { name: "Oturumlar", exact: true }).click();
  await page.getByRole("combobox", { name: "Sınav", exact: true }).selectOption(existingExam.id);
  const attemptList = page.getByRole("list", { name: "Sınav oturumları", exact: true });
  await expect(attemptList).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Öğrenci ara", exact: true });
  await search.fill("başka öğrenci");
  await expect(page.getByText("Filtrelere uyan oturum bulunamadı.")).toBeVisible();
  await page.getByRole("button", { name: "Filtreleri temizle", exact: true }).press("Enter");
  await expect(search).toBeFocused();
  await search.fill("tarayici");
  await page.getByRole("checkbox", { name: "Risk puanı olanlar" }).check();
  await expect(attemptList.getByText("Risk 5 / 100", { exact: true })).toBeVisible();
  const summary = attemptList.locator("summary");
  await summary.press("Enter");
  await expect(attemptList.getByText("1 × 5 = 5 puan", { exact: true })).toBeVisible();
  await expect(attemptList.getByText("Sekme görünürlüğü kayboldu", { exact: false })).toBeVisible();
  const review = page.getByRole("combobox", { name: "İnceleme durumu", exact: true });
  await review.selectOption("pending");
  await attemptList.getByRole("button", { name: /İncelemeyi tamamla/ }).press("Enter");
  const decision = page.getByRole("dialog", { name: "İnceleme sonucu" });
  await decision.getByRole("combobox", { name: "Karar" }).selectOption("follow_up");
  await decision.getByRole("textbox", { name: "Gerekçe" }).fill("Sekme olayının bağlamı kontrol edilecek.");
  await decision.getByRole("button", { name: "Kararı kaydet" }).click();
  await expect(page.getByText("İnceleme tamamlandı.", { exact: true })).toBeVisible();
  await expect(page.getByText("Filtrelere uyan oturum bulunamadı.")).toBeVisible();
  await expect(attemptList).toHaveCount(0);
  await expect(page.getByText("1 oturumdan 0 eşleşme · 0 gösteriliyor", { exact: true })).toBeFocused();
  await review.selectOption("follow_up");
  await expect(attemptList.getByText("Sekme olayının bağlamı kontrol edilecek.", { exact: true })).toBeVisible();
  await review.selectOption("reviewed");
  page.once("dialog", dialog => dialog.accept());
  await attemptList.getByRole("button", { name: /Yeniden aç/ }).press("Enter");
  await expect(page.getByText("İnceleme yeniden açıldı.", { exact: true })).toBeVisible();
  await review.selectOption("pending");
  await expect(attemptList.getByRole("button", { name: /İncelemeyi tamamla/ })).toBeVisible();
  expect(await attemptList.evaluate(list => list.scrollWidth === list.clientWidth)).toBe(true);
});

test("Çevrimdışı son seçim kaydedilir, eski sekme güncel taslağı kesinleştiremez", async ({ page, playwright, adminApi, baseURL }) => {
  const { runId, instructor, student } = await createAccounts(adminApi);
  const title = `Çevrimdışı seçim ${runId}`;
  const exam = await createStudentExam(playwright.request, baseURL, instructor, student, title, [`${runId} numaralı soru?`]);
  await loginPage(page, student);
  const launched = page.waitForResponse(`**/api/exams/${exam.id}/sessions`);
  await page.getByRole("button", { name: `${title}: Sınava gir`, exact: true }).click();
  const { id, currentQuestion }: Session = await (await launched).json();
  const sessionUrl = `/api/sessions/${id}`;
  const first = page.getByRole("radio", { name: options[0], exact: true });
  const second = page.getByRole("radio", { name: options[1], exact: true });
  const finish = page.getByRole("button", { name: "Kaydet ve teslim et", exact: true });
  const saved = page.getByRole("status").filter({ hasText: "Taslak kaydedildi." });
  await expect(first).toBeVisible();
  await page.context().setOffline(true);
  await expect(page.getByRole("status").filter({ hasText: "Bağlantı kesildi." })).toBeVisible();
  await first.check();
  await second.check();
  await expect(page.getByRole("status").filter({ hasText: "Seçimin bu tarayıcıda bekliyor." })).toBeVisible();
  await expect(finish).toBeDisabled();

  // Drop only the acknowledgement after the real API has saved the draft.
  await page.route(`**${sessionUrl}/answer-draft`, async route => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await response.dispose();
    await route.abort("connectionreset");
  }, { times: 1 });
  const restored = page.waitForResponse(response => new URL(response.url()).pathname === `${sessionUrl}/events`
    && response.request().postDataJSON().type === "connection_restored");
  const retried = page.waitForResponse(`**${sessionUrl}/answer-draft`);
  await page.context().setOffline(false);
  expect((await restored).status()).toBe(204);
  expect((await retried).request().postDataJSON()).toMatchObject({ expectedVersion: 0, optionIndex: 1 });
  await expect(saved).toBeVisible();
  expect(await json<Session>(await page.request.get(sessionUrl))).toMatchObject({
    answeredCount: 0, answerDraft: { questionId: currentQuestion?.id, optionIndex: 1, version: 1 },
  });

  const staleTab = await page.context().newPage();
  await staleTab.goto("/");
  await staleTab.getByRole("button", { name: `${title}: Sınava devam et`, exact: true }).click();
  await expect(staleTab.getByRole("radio", { name: options[1], exact: true })).toBeChecked();
  await first.check();
  await expect(saved).toBeVisible();
  const conflict = staleTab.waitForResponse(`**${sessionUrl}/answers`);
  await staleTab.getByRole("button", { name: "Kaydet ve teslim et", exact: true }).click();
  const rejected = await conflict;
  expect(rejected.request().postDataJSON()).toMatchObject({ expectedVersion: 1, optionIndex: 1 });
  expect(rejected.status()).toBe(409);
  await expect(staleTab.getByRole("status").filter({ hasText: "Güncel seçim gösteriliyor." })).toBeVisible();
  await expect(staleTab.getByRole("radio", { name: options[0], exact: true })).toBeChecked();
  expect(await json<Session>(await page.request.get(sessionUrl))).toMatchObject({
    status: "active", answeredCount: 0, answerDraft: { optionIndex: 0, version: 2 },
  });
  await staleTab.close();

  // Lose both the final response and the fallback status check. A manual retry must reuse the request ID.
  await page.route(`**${sessionUrl}/answers`, async route => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await response.dispose();
    await route.abort("connectionreset");
  }, { times: 1 });
  await page.route(`**${sessionUrl}`, route => route.abort("connectionreset"), { times: 1 });
  const sent = page.waitForRequest(`**${sessionUrl}/answers`);
  await finish.click();
  const answer = (await sent).postDataJSON();
  expect(answer).toMatchObject({ expectedVersion: 2, optionIndex: 0, requestId: expect.any(String) });
  await expect(page.getByRole("alert").filter({ hasText: "Sunucuya ulaşılamadı." })).toBeVisible();
  const replay = page.waitForResponse(`**${sessionUrl}/answers`);
  await finish.click();
  expect((await replay).request().postDataJSON()).toEqual(answer);
  await expect(page.getByRole("heading", { name: "Sınav tamamlandı", exact: true })).toBeVisible();
  expect(await json<Session>(await page.request.get(sessionUrl))).toMatchObject({ status: "submitted", answeredCount: 1 });
});

async function startRecoveryExam(page: Page, adminApi: APIRequestContext, factory: APIRequest, baseURL?: string, count = 1) {
  const { runId, instructor, student } = await createAccounts(adminApi);
  const title = `Taslak kurtarma ${runId}`;
  const prompts = Array.from({ length: count }, (_, i) => `${runId} numaralı sınav, soru ${i + 1}?`);
  const exam = await createStudentExam(factory, baseURL, instructor, student, title, prompts);
  await loginPage(page, student);
  const launched = page.waitForResponse(`**/api/exams/${exam.id}/sessions`);
  await page.getByRole("button", { name: `${title}: Sınava gir`, exact: true }).click();
  const session: Session = await (await launched).json();
  await expect(page.getByRole("radio").first()).toBeVisible();
  return { title, path: `/api/sessions/${session.id}`, questionId: session.currentQuestion!.id };
}

async function disconnectBeforeClose(page: Page, ...otherTabs: Page[]) {
  await page.context().setOffline(true);
  for (const tab of [page, ...otherTabs]) {
    await expect(tab.getByText(/Bağlantı kesildi\./)).toBeVisible();
  }
}

async function closeOffline(tab: Page) {
  // Unload before closing the target. Disconnecting Chromium's debugger can
  // otherwise lift offline emulation while the exam's online listener is live.
  tab.once("dialog", dialog => dialog.accept());
  await tab.goto("about:blank");
  await tab.close();
}

test("Sekme kapatıldığında son çevrimdışı seçim geri yüklenir ve açık onay bekler", async ({ page, context, playwright, adminApi, baseURL }) => {
  const { title, path, questionId } = await startRecoveryExam(page, adminApi, playwright.request, baseURL);
  await page.getByRole("radio").nth(0).check();
  await expect(page.getByText(/Taslak kaydedildi\./)).toBeVisible();
  await disconnectBeforeClose(page);
  await page.getByRole("radio").nth(1).check();
  await page.getByRole("radio").nth(2).check();
  await expect(page.getByText(/Seçimin bu tarayıcıda bekliyor/)).toBeVisible();
  await page.getByRole("button", { name: "Sonuçlarım", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sonuçlarım" })).toBeVisible();
  await page.getByRole("button", { name: "Sınavlarım", exact: true }).click();
  await expect(page.getByRole("radio").nth(2)).toBeChecked();
  await closeOffline(page);
  await context.setOffline(false);

  expect(await json<Session>(await context.request.get(path))).toMatchObject({
    answeredCount: 0, answerDraft: { questionId, optionIndex: 0, version: 1 },
  });
  const resumed = await context.newPage();
  await resumed.goto("/");
  const saved = resumed.waitForResponse(`**${path}/answer-draft`);
  await resumed.getByRole("button", { name: `${title}: Sınava devam et` }).click();
  expect((await saved).request().postDataJSON()).toEqual({ questionId, optionIndex: 2, expectedVersion: 1 });
  await expect(resumed.getByText(/seçimin geri yüklendi/)).toBeVisible();
  await expect(resumed.getByRole("radio").nth(2)).toBeChecked();
  expect(await resumed.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("exam:unsynced:")))).toEqual([]);
  expect(await json<Session>(await resumed.request.get(path))).toMatchObject({
    status: "active", answeredCount: 0, answerDraft: { questionId, optionIndex: 2, version: 2 },
  });
  await resumed.getByRole("button", { name: "Kaydet ve teslim et" }).click();
  await expect(resumed.getByRole("heading", { name: "Sınav tamamlandı" })).toBeVisible();
});

test("Önceki soruda kalan sekme yeni sorunun çevrimdışı seçimini silemez", async ({ page, context, playwright, adminApi, baseURL }) => {
  const { title, path } = await startRecoveryExam(page, adminApi, playwright.request, baseURL, 2);
  const old = await context.newPage();
  await old.goto("/");
  await old.getByRole("button", { name: `${title}: Sınava devam et` }).click();
  await expect(old.getByRole("radio").first()).toBeVisible();
  await page.getByRole("radio").first().check();
  await page.getByRole("button", { name: "Kaydet ve ilerle" }).click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("value", "1");
  await disconnectBeforeClose(page, old);
  await page.getByRole("radio").nth(2).check();
  await old.getByRole("radio").nth(1).check();
  await closeOffline(old);
  await closeOffline(page);
  await context.setOffline(false);
  expect((await json<Session>(await context.request.get(path))).answerDraft).toBeUndefined();
  const resumed = await context.newPage();
  await resumed.goto("/");
  await resumed.getByRole("button", { name: `${title}: Sınava devam et` }).click();
  await expect(resumed.getByText(/seçimin geri yüklendi/)).toBeVisible();
  expect(await json<Session>(await resumed.request.get(path))).toMatchObject({
    answeredCount: 1, answerDraft: { optionIndex: 2, version: 1 },
  });
});

test("Kurtarma sırasında daha yeni sunucu taslağı korunur", async ({ page, context, playwright, adminApi, baseURL }) => {
  const { title, path, questionId } = await startRecoveryExam(page, adminApi, playwright.request, baseURL);
  await disconnectBeforeClose(page);
  await page.getByRole("radio").nth(1).check();
  await expect(page.getByText(/Seçimin bu tarayıcıda bekliyor/)).toBeVisible();
  await closeOffline(page);
  await context.setOffline(false);
  await json(await context.request.put(`${path}/answer-draft`, {
    headers: examHeaders, data: { questionId, optionIndex: 3, expectedVersion: 0 },
  }));
  const resumed = await context.newPage();
  await resumed.goto("/");
  await resumed.getByRole("button", { name: `${title}: Sınava devam et` }).click();
  await expect(resumed.getByText(/B seçeneği bekliyordu/)).toBeVisible();
  await expect(resumed.getByRole("radio").nth(3)).toBeChecked();
  expect(await json<Session>(await resumed.request.get(path))).toMatchObject({
    answeredCount: 0, answerDraft: { questionId, optionIndex: 3, version: 1 },
  });
});

test("Süresi dolan seçim geri yüklenmez ve çıkışta yalnız ilgili hesabın taslağı temizlenir", async ({ page, context, playwright, adminApi, baseURL }) => {
  const { path } = await startRecoveryExam(page, adminApi, playwright.request, baseURL);
  await disconnectBeforeClose(page);
  await page.getByRole("radio").first().check();
  const key = await page.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith("exam:unsynced:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({ ...draft, deadline: Date.now() - 1000 }));
    localStorage.setItem("exam:unsynced:other:session", JSON.stringify(draft));
    return key;
  });
  await closeOffline(page);
  await context.setOffline(false);
  const resumed = await context.newPage();
  await resumed.goto("/");
  await resumed.getByRole("button", { name: /: Sınava devam et$/ }).click();
  await expect(resumed.getByText("Yanıtlamak için bir seçenek işaretle.")).toBeVisible();
  expect(await resumed.evaluate(k => localStorage.getItem(k), key)).toBeNull();
  await resumed.route(`**${path}/answer-draft`, route => route.abort());
  await resumed.getByRole("radio").nth(1).check();
  await expect(resumed.getByText(/Otomatik olarak yeniden deneniyor/)).toBeVisible();
  const logout = resumed.getByRole("button", { name: "Çıkış yap", exact: true });
  resumed.once("dialog", dialog => dialog.dismiss());
  await logout.click();
  expect(await resumed.evaluate(k => localStorage.getItem(k), key)).not.toBeNull();
  resumed.once("dialog", dialog => dialog.accept());
  await logout.click();
  await expect(resumed.getByRole("heading", { name: "Oturum aç" })).toBeVisible();
  expect(await resumed.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("exam:unsynced:"))))
    .toEqual(["exam:unsynced:other:session"]);
});

test("Depolama engelliyken seçim bellekte bekler ve bağlantı gelince teslim edilebilir", async ({ page, context, playwright, adminApi, baseURL }) => {
  await page.addInitScript(() => {
    for (const name of ["localStorage", "sessionStorage"]) {
      Object.defineProperty(window, name, { get() { throw new DOMException("Access denied", "SecurityError"); } });
    }
  });
  await startRecoveryExam(page, adminApi, playwright.request, baseURL);
  await context.setOffline(true);
  await page.getByRole("radio").nth(1).check();
  await expect(page.getByText(/yalnızca bu sekmede bekliyor/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Kaydet ve teslim et" })).toBeDisabled();
  await context.setOffline(false);
  await expect(page.getByText(/Taslak kaydedildi\./)).toBeVisible();
  await page.getByRole("button", { name: "Kaydet ve teslim et" }).click();
  await expect(page.getByRole("heading", { name: "Sınav tamamlandı" })).toBeVisible();
});

test("Üç rol ile adaptif sınav, seçim açıklaması ve kapandıktan sonra sonuç yayımı", async ({ page, browser, baseURL }) => {
  test.setTimeout(125_000);
  const email = process.env.TEST_ADMIN_EMAIL ?? process.env.SMOKE_ADMIN_EMAIL;
  const password = process.env.TEST_ADMIN_PASSWORD ?? process.env.SMOKE_ADMIN_PASSWORD;
  if (!email || !password) throw new Error("Yalıtılmış yönetici bilgileri gerekiyor.");
  await loginPage(page, { email, password });
  const key = randomUUID().slice(0, 8);
  async function register(role: "student" | "instructor") {
    const user = { email: `${role}-defense-${key}@exam-test.invalid`, password: randomUUID() };
    await page.getByLabel("Ad soyad", { exact: true }).fill(`Tarayıcı ${role} ${key}`);
    await page.getByLabel("E-posta", { exact: true }).fill(user.email);
    await page.getByRole("combobox", { name: "Rol", exact: true }).selectOption(role);
    await page.getByLabel("İlk parola", { exact: true }).fill(user.password);
    await page.getByRole("button", { name: "Kullanıcıyı oluştur", exact: true }).click();
    await expect(page.getByText(user.email, { exact: true })).toBeVisible();
    return user;
  }

  const instructor = await register("instructor");
  const student = await register("student");
  for (const action of ["Kurtarma kodu oluştur", "Hesabı devre dışı bırak"]) {
    const trigger = page.getByRole("button", { name: `Tarayıcı student ${key}: ${action}`, exact: true });
    await trigger.press("Enter");
    const dialog = page.getByRole("dialog", { name: action, exact: true });
    await expect(dialog.getByRole("heading", { name: action })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  }
  await page.getByRole("button", { name: "Çıkış yap", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Oturum aç" })).toBeVisible();
  await loginPage(page, instructor);
  const title = `Adaptif uygulama ${key}`;
  for (const difficulty of ["medium", "easy"]) {
    await json(await page.request.post("/api/questions", {
      headers: examHeaders, data: { topic: title, difficulty, prompt: `Soru ${difficulty} ${key}?`, options, correctIndex: 0 },
    }));
  }
  const studentPage = await browser.newPage({ baseURL });
  try {
    const closeTime = Date.now() + 35_000;
    const exam = await json<{ id: string }>(await page.request.post("/api/exams", {
      headers: examHeaders, data: {
        ...examData(title, student.email, { topic: title, count: 2 }),
        mode: "adaptive", closesAt: new Date(closeTime).toISOString(),
      },
    }));
    const menu = page.getByRole("navigation", { name: "Panel menüsü" });
    await menu.getByRole("button", { name: "Oturum inceleme", exact: true }).click();
    await expect(page.getByText("Canlı güncellemeler açık", { exact: true })).toBeVisible();
    await loginPage(studentPage, student);
    await studentPage.getByRole("button", { name: `${title}: Sınava gir`, exact: true }).click();
    for (const [index, level] of ["medium", "easy"].entries()) {
      await expect(studentPage.locator("legend")).toHaveText(`Soru ${level} ${key}?`);
      await studentPage.getByRole("radio", { name: options[index], exact: true }).check();
      await studentPage.getByRole("button", {
        name: index === 0 ? "Kaydet ve ilerle" : "Kaydet ve teslim et", exact: true,
      }).click();
    }
    await studentPage.getByRole("button", { name: "Sınavlarıma dön" }).click();
    await studentPage.getByRole("button", { name: "Sonuçlarım", exact: true }).click();
    await expect(studentPage.getByText("Yayın bekleniyor", { exact: true })).toBeVisible();
    await expect(studentPage.getByText("50", { exact: true })).toHaveCount(0);
    await expect(studentPage.getByRole("heading", { name: "Puan gelişimi" })).toHaveCount(0);
    await expect(studentPage.getByRole("list", { name: "Konu başarı oranları" })).toHaveCount(0);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.locator("summary").filter({ hasText: "Adaptif soru seçimi · 2 soru" }).click();
    const steps = page.getByRole("list", { name: "Sınav oturumları" });
    await expect(steps.getByText("Hedef Zor", { exact: true })).toBeVisible();
    await expect(steps.getByText("Seçilen Kolay", { exact: true })).toBeVisible();
    await expect(steps.getByText(/en yakın düzey seçildi/)).toBeVisible();
    expect(await steps.evaluate(list => list.scrollWidth === list.clientWidth)).toBe(true);
    await menu.getByRole("button", { name: "Raporlar", exact: true }).click();
    await expect(page.locator(".stat-card").filter({ hasText: "Katılım oranı" })).toContainText("%100");
    await expect(page.getByRole("combobox", { name: "Sınav", exact: true })).toHaveValue(exam.id);
    await expect.poll(() => Date.now(), { timeout: 40_000, intervals: [500] }).toBeGreaterThan(closeTime);
    await page.getByRole("button", { name: "Sonuçları yayımla", exact: true }).click();
    await expect(page.getByText(/Yayın tarihi/)).toBeVisible();
    await studentPage.getByRole("button", { name: "Sonuçları güncelle" }).click();
    const result = studentPage.getByRole("row").filter({ hasText: title });
    await expect(result).toContainText("50 / 100");
    await expect(result).toContainText("1 / 2");
    await expect(result).toContainText("Yayımlandı");
    await expect(studentPage.getByRole("heading", { name: "Puan gelişimi" })).toBeVisible();
    await expect(studentPage.getByRole("list", { name: "Konu başarı oranları" }))
      .toContainText("2 soru · 1 doğru · 1 yanlış · 0 boş");
  } finally {
    await studentPage.close();
  }
});

test("Yayımlanan puanlar tamamlanma sırasındadır ve grafikten seçilen sınav konu dağılımını değiştirir", async ({ page, request, adminApi }) => {
  test.setTimeout(90_000);
  const { instructor, student, runId } = await createAccounts(adminApi);
  await loginApi(request, instructor, "instructor");
  await loginApi(page.request, student, "student");
  const topic = `Sıralama ${runId}`;
  for (const prompt of ["Birleştirme", "Böl ve yönet"]) {
    await json(await request.post("/api/questions", {
      headers: examHeaders, data: { topic, prompt, difficulty: "medium", options, correctIndex: 0 },
    }));
  }
  const closes = Date.now() + 20_000;
  const exams: { id: string; title: string; sessionId: string }[] = [];
  for (const [index, title] of ["İlk uygulama", "Son uygulama"].entries()) {
    const { id } = await json<{ id: string }>(await request.post("/api/exams", {
      headers: examHeaders,
      data: { ...examData(title, student.email, { topic, count: 2 }), closesAt: new Date(closes).toISOString() },
    }));
    let session = await json<Session>(await page.request.post(`/api/exams/${id}/sessions`, { headers: examHeaders }));
    for (let n = 0; n <= index; n++) {
      session = await json<Session>(await page.request.post(`/api/sessions/${session.id}/answers`, {
        headers: examHeaders,
        data: { questionId: session.currentQuestion?.id, optionIndex: index === 0 ? 1 : 0, requestId: randomUUID() },
      }));
    }
    await json(await page.request.post(`/api/sessions/${session.id}/submit`, { headers: examHeaders }));
    exams.push({ id, title, sessionId: session.id });
  }
  await expect.poll(() => Date.now(), { timeout: 25_000 }).toBeGreaterThan(closes);
  // Publish in reverse order to distinguish the two timelines.
  for (const exam of [...exams].reverse()) {
    await json(await request.patch(`/api/exams/${exam.id}/results-publication`, { headers: examHeaders }));
  }
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto("/");
  await page.getByRole("button", { name: "Koyu tema" }).click();
  await page.getByRole("button", { name: "Sonuçlarım", exact: true }).click();
  const plot = page.getByRole("group", { name: "Tamamlanma sırasına göre sınav puanları" });
  const bars = plot.getByRole("button");
  await expect(bars).toHaveCount(2);
  await expect(bars.first()).toHaveAccessibleName(/İlk uygulama, .* 0 puan/);
  await expect(bars.last()).toHaveAccessibleName(/Son uygulama, .* 100 puan/);
  const filter = page.getByRole("combobox", { name: "Konu performansı için sınav" });
  const topics = page.getByRole("list", { name: "Konu başarı oranları" });
  await expect(topics).toContainText("4 soru · 2 doğru · 1 yanlış · 1 boş");
  await bars.first().press("Enter");
  await expect(filter).toHaveValue(exams[0].sessionId);
  await expect(topics).toContainText("2 soru · 0 doğru · 1 yanlış · 1 boş");
  await filter.selectOption(exams[1].sessionId);
  await expect(bars.last()).toHaveAttribute("aria-pressed", "true");
  await expect(topics).toContainText("2 soru · 2 doğru · 0 yanlış · 0 boş");
  await filter.selectOption("");
  await expect(topics).toContainText("%50");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

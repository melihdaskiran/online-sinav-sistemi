import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type APIRequest, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";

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

async function createAccounts(request: APIRequestContext) {
  const email = process.env.TEST_ADMIN_EMAIL ?? process.env.SMOKE_ADMIN_EMAIL;
  const password = process.env.TEST_ADMIN_PASSWORD ?? process.env.SMOKE_ADMIN_PASSWORD;
  if (!email || !password) throw new Error("Yalıtılmış veritabanı için TEST_ADMIN_EMAIL ve TEST_ADMIN_PASSWORD gerekiyor.");
  await loginApi(request, { email, password }, "admin");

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

test("Öğrenci bağlantı hatası ve yenileme sonrasında aynı sınavı klavyeyle eksiksiz teslim eder", async ({ page, playwright, request, baseURL }) => {
  const { runId, instructor, student } = await createAccounts(request);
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
  await page.getByRole("button", { name: "Yanıtı kaydet", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Yanıtların kaydedildi" })).toBeFocused();
  await page.getByRole("button", { name: "Sınavı gönder", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Sınav tamamlandı" })).toBeFocused();
  const submitted = await json<Session>(await page.request.get(`/api/sessions/${replay.id}`));
  expect(submitted).toMatchObject({ status: "submitted", answeredCount: 2, result: null });
});

test("Öğrenci klavyeyle seçtiği taslağı sayfa yenilendiğinde görür ve yanıtı bir kez kesinleştirir", async ({ page, playwright, request, baseURL }) => {
  const { runId, instructor, student } = await createAccounts(request);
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
});

test("Eğitmen ders ve konu açar, soruyu düzenleyip arşivler ve mevcut sınav sorusu korunur", async ({ page, request, playwright, baseURL }) => {
  const { runId, instructor, student } = await createAccounts(request);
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

  await menu.getByRole("button", { name: "Sınavlar", exact: true }).click();
  const existingExamData = examData(`Mevcut sınav ${runId}`, student.email, { topicId, count: 1 });
  await page.getByLabel("Sınav adı", { exact: true }).fill(existingExamData.title);
  await topicSelect.selectOption({ label: `${courseName} · ${topicName}` });
  await page.getByLabel("Açılış zamanı", { exact: true }).fill(istanbulDateInput(existingExamData.opensAt));
  await page.getByLabel("Kapanış zamanı", { exact: true }).fill(istanbulDateInput(existingExamData.closesAt));
  await page.getByLabel("Öğrenci e-posta adresleri").fill(student.email);
  await page.getByLabel("Atanan öğrencilere yayımla", { exact: true }).check();
  const created = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/exams" && response.request().method() === "POST");
  await page.getByRole("button", { name: "Sınav oluştur", exact: true }).click();
  const examResponse = await created;
  expect(examResponse.status()).toBe(200);
  const existingExam: { id: string; topicQuotas: unknown } = await examResponse.json();
  expect(existingExam.topicQuotas).toMatchObject([{ topicId, count: 1 }]);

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
  const withoutActiveQuestion = await page.request.post("/api/exams", {
    headers: examHeaders, data: examData(`Arşiv kontrolü ${runId}`, student.email, { topicId, count: 1 }),
  });
  expect(withoutActiveQuestion.status()).toBe(400);

  const studentApi = await playwright.request.newContext({ baseURL });
  try {
    await loginApi(studentApi, student, "student");
    const session = await json<Session>(await studentApi.post(`/api/exams/${existingExam.id}/sessions`, { headers: examHeaders }));
    expect(session.currentQuestion).toMatchObject({ prompt: originalPrompt, topic: topicName });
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

  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "PDF indir", exact: true }).click();
  const pdf = await downloaded;
  expect(pdf.suggestedFilename()).toBe("sinav-raporu.pdf");
  const bytes = await readFile(await pdf.path());
  expect(bytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  expect(bytes.length).toBeGreaterThan(1000);
});

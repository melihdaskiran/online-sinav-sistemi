import { randomUUID } from "node:crypto";
import { expect, test as base, type APIRequest, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";

const headers = { "X-Exam-Request": "1" };

type Account = { id: string; email: string; password: string; name: string };
type Session = { id: string; status: string; currentQuestion: unknown; result: unknown };

async function read<T>(response: Pick<APIResponse, "status" | "url" | "json">, status = 200): Promise<T> {
  expect(response.status(), new URL(response.url()).pathname).toBe(status);
  return response.json() as Promise<T>;
}

async function login(context: APIRequestContext, { email, password }: { email: string; password: string }) {
  const response = await context.post("/api/auth/login", { headers, data: { email, password } });
  expect(response.status()).toBe(200);
}

const test = base.extend<{}, { adminApi: APIRequestContext }>({
  adminApi: [async ({ playwright }, use, worker) => {
    const email = process.env.TEST_ADMIN_EMAIL ?? process.env.SMOKE_ADMIN_EMAIL;
    const password = process.env.TEST_ADMIN_PASSWORD ?? process.env.SMOKE_ADMIN_PASSWORD;
    if (!email || !password) throw new Error("Yalıtılmış veritabanı için test yönetici hesabı gerekiyor.");

    const admin = await playwright.request.newContext({ baseURL: worker.project.use.baseURL });
    try {
      await login(admin, { email, password });
      await use(admin);
    } finally {
      await admin.dispose();
    }
  }, { scope: "worker" }],
});

async function loginPage(page: Page, account: Account) {
  await login(page.request, account);
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Panel menüsü" })).toBeVisible();
}

async function prepareExam(request: APIRequest, admin: APIRequestContext, baseURL: string | undefined) {
  const id = randomUUID().slice(0, 8);
  const author = await request.newContext({ baseURL });
  try {
    async function createAccount(role: "student" | "instructor", label: string): Promise<Account> {
      const account = { email: randomUUID() + "@exam-test.invalid", password: randomUUID(), name: label + " " + id };
      const response = await admin.post("/api/users", { headers, data: { ...account, role } });
      const created = await read<{ id: string }>(response, 201);
      return { ...account, id: created.id };
    }

    const instructor = await createAccount("instructor", "Sınav sahibi");
    const otherInstructor = await createAccount("instructor", "Başka eğitmen");
    const student = await createAccount("student", "Sınava devam eden");
    const finishedStudent = await createAccount("student", "Sınavı teslim eden");
    await login(author, instructor);

    const title = "Sınav oturumu " + id;
    const prompt = "Oturum kontrolü " + id + " sorusu?";
    await read(await author.post("/api/questions", {
      headers,
      data: { topic: title, prompt, difficulty: "medium", options: ["Bir", "İki", "Üç", "Dört"], correctIndex: 0 },
    }));

    const now = Date.now();
    const exam = await read<{ id: string }>(await author.post("/api/exams", {
      headers,
      data: {
        title, mode: "fixed", durationMinutes: 5, published: true, topicQuotas: [{ topic: title, count: 1 }],
        opensAt: new Date(now - 60_000).toISOString(), closesAt: new Date(now + 10 * 60_000).toISOString(),
        studentEmails: [student.email, finishedStudent.email],
      },
    }));
    return { ...exam, title, prompt, instructor, otherInstructor, student, finishedStudent };
  } finally {
    await author.dispose();
  }
}

function isFullscreen(page: Page) {
  return page.evaluate(() => document.fullscreenElement === document.documentElement);
}

test("Sınavı başlatmak tam ekranı ister ve başarısız başlangıçta geri çıkar", async ({ page, playwright, adminApi, baseURL }) => {
  const exam = await prepareExam(playwright.request, adminApi, baseURL);
  await loginPage(page, exam.student);

  const endpoint = "**/api/exams/" + exam.id + "/sessions";
  let releaseResponse!: () => void;
  const responseGate = new Promise<void>(resolve => { releaseResponse = resolve; });
  await page.route(endpoint, async route => {
    await responseGate;
    await route.fulfill({ status: 409, json: { message: "Oturum açılamadı." } });
  }, { times: 1 });

  const start = page.getByRole("button", { name: exam.title + ": Sınava gir", exact: true });
  try {
    await start.press("Enter");
    await expect.poll(() => isFullscreen(page)).toBe(true);
    await expect(start).toBeDisabled();
  } finally {
    releaseResponse();
  }
  await expect(page.getByText("Oturum açılamadı.", { exact: true })).toBeVisible();
  await expect.poll(() => isFullscreen(page)).toBe(false);

  await start.click();
  await expect(page.getByText(exam.prompt, { exact: true })).toBeVisible();
  await expect.poll(() => isFullscreen(page)).toBe(true);
  await page.getByRole("button", { name: "Sınav listesine dön", exact: true }).click();
  await expect.poll(() => isFullscreen(page)).toBe(false);

  // Simulate the browser rejecting the next fullscreen request while leaving the session API real.
  await page.evaluate(() => {
    const original = document.documentElement.requestFullscreen;
    document.documentElement.requestFullscreen = function (this: HTMLElement) {
      this.requestFullscreen = original;
      return Promise.reject(new DOMException("Full screen request denied", "NotAllowedError"));
    };
  });

  await page.getByRole("button", { name: exam.title + ": Sınava devam et", exact: true }).click();
  await expect(page.getByText(exam.prompt, { exact: true })).toBeVisible();
  expect(await isFullscreen(page)).toBe(false);
  await page.getByRole("button", { name: "Tam ekran", exact: true }).click();
  await expect.poll(() => isFullscreen(page)).toBe(true);
  await page.getByRole("button", { name: "Parolayı değiştir", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Parolayı değiştir", exact: true })).toBeVisible();
  await expect.poll(() => isFullscreen(page)).toBe(false);
});

test("Eğitmen tamamlanan oturumları filtreler ve kendi aktif oturumunu iptal eder", async ({
  page, browser, playwright, adminApi, baseURL,
}) => {
  const exam = await prepareExam(playwright.request, adminApi, baseURL);
  const finisher = await playwright.request.newContext({ baseURL });
  const outsider = await playwright.request.newContext({ baseURL });
  const teacher = await browser.newPage({ baseURL });
  const startPath = "/api/exams/" + exam.id + "/sessions";
  try {
    await login(finisher, exam.finishedStudent);
    const finished = await read<Session>(await finisher.post(startPath, { headers }));
    const submitted = await read<Session>(await finisher.post("/api/sessions/" + finished.id + "/submit", { headers }));
    expect(submitted.status).toBe("submitted");

    await loginPage(page, exam.student);
    const startedResponse = page.waitForResponse(response => new URL(response.url()).pathname === startPath
      && response.request().method() === "POST");
    await page.getByRole("button", { name: exam.title + ": Sınava gir", exact: true }).click();
    const started = await read<Session>(await startedResponse);
    expect(started.status).toBe("active");
    await expect(page.getByText(exam.prompt, { exact: true })).toBeVisible();

    const sessionPath = "/api/sessions/" + started.id;
    expect((await page.request.post(sessionPath + "/cancel", { headers })).status()).toBe(403);
    await login(outsider, exam.otherInstructor);
    expect((await outsider.post(sessionPath + "/cancel", { headers })).status()).toBe(404);

    await loginPage(teacher, exam.instructor);
    expect((await teacher.request.post("/api/sessions/" + finished.id + "/cancel", { headers })).status()).toBe(409);
    await teacher.getByRole("button", { name: "Oturum inceleme", exact: true }).click();
    const filter = teacher.getByRole("combobox", { name: "Oturum durumu", exact: true });
    await filter.selectOption({ label: "Teslim edildi" });
    await expect(teacher.getByRole("heading", { name: exam.finishedStudent.name, exact: true })).toBeVisible();
    await expect(teacher.getByRole("heading", { name: exam.student.name, exact: true })).toHaveCount(0);

    await filter.selectOption({ label: "Sürüyor" });
    await expect(teacher.getByRole("heading", { name: exam.student.name, exact: true })).toBeVisible();
    const confirmation = teacher.waitForEvent("dialog").then(async dialog => {
      expect(dialog.message()).toContain(exam.student.name);
      await dialog.accept();
    });
    const cancelledResponse = teacher.waitForResponse(response =>
      new URL(response.url()).pathname === sessionPath + "/cancel" && response.request().method() === "POST");
    await teacher.getByRole("button", { name: /Oturumu iptal et/ }).click();
    await confirmation;
    expect((await cancelledResponse).status()).toBe(204);
    expect((await teacher.request.post(sessionPath + "/cancel", { headers })).status()).toBe(204);

    await filter.selectOption({ label: "İptal edildi" });
    await expect(teacher.getByRole("heading", { name: exam.student.name, exact: true })).toBeVisible();
    await expect(teacher.getByRole("button", { name: /Oturumu iptal et/ })).toHaveCount(0);

    await page.bringToFront();
    await expect(page.getByRole("heading", { name: "Sınav oturumu iptal edildi", exact: true }))
      .toBeVisible({ timeout: 25_000 });
    const ended = await read<Session>(await page.request.post(startPath, { headers }));
    expect(ended).toMatchObject({ id: started.id, status: "cancelled", currentQuestion: null, result: null });
  } finally {
    await teacher.close();
    await outsider.dispose();
    await finisher.dispose();
  }
});

test("Eşzamanlı teslim ve iptalde yalnızca ilk işlem oturumun sonucunu belirler", async ({ playwright, adminApi, baseURL }) => {
  const exam = await prepareExam(playwright.request, adminApi, baseURL);
  const instructor = await playwright.request.newContext({ baseURL });
  const student = await playwright.request.newContext({ baseURL });
  try {
    await Promise.all([login(instructor, exam.instructor), login(student, exam.student)]);
    const started = await read<Session>(await student.post("/api/exams/" + exam.id + "/sessions", { headers }));
    const sessionPath = "/api/sessions/" + started.id;
    const [cancel, submit] = await Promise.all([
      instructor.post(sessionPath + "/cancel", { headers }),
      student.post(sessionPath + "/submit", { headers }),
    ]);

    expect([204, 409]).toContain(cancel.status());
    const endedStatus = cancel.status() === 204 ? "cancelled" : "submitted";
    expect((await read<Session>(submit)).status).toBe(endedStatus);
    expect((await read<Session>(await student.get(sessionPath))).status).toBe(endedStatus);
    const report = await read<{ completedCount: number }>(
      await instructor.get("/api/exams/" + exam.id + "/report/summary"),
    );
    expect(report.completedCount).toBe(endedStatus === "submitted" ? 1 : 0);
  } finally {
    await student.dispose();
    await instructor.dispose();
  }
});

test("İnceleme kararı gerekçesiyle kaydedilir ve sınav sahibine özel kalır", async ({ playwright, adminApi, baseURL }) => {
  const exam = await prepareExam(playwright.request, adminApi, baseURL);
  const instructor = await playwright.request.newContext({ baseURL });
  const outsider = await playwright.request.newContext({ baseURL });
  const student = await playwright.request.newContext({ baseURL });

  try {
    await Promise.all([
      login(instructor, exam.instructor), login(outsider, exam.otherInstructor), login(student, exam.student),
    ]);
    const started = await read<Session>(await student.post("/api/exams/" + exam.id + "/sessions", { headers }));
    const sessionPath = "/api/sessions/" + started.id;
    const reviewPath = sessionPath + "/review";
    const reportPath = "/api/exams/" + exam.id + "/report";
    expect((await student.post(sessionPath + "/events", {
      headers, data: { type: "tab_hidden", eventId: randomUUID() },
    })).status()).toBe(204);
    await read<Session>(await student.post(sessionPath + "/submit", { headers }));

    async function getAttempt() {
      const report = await read<{ attempts: Record<string, unknown>[] }>(await instructor.get(reportPath));
      expect(report.attempts).toHaveLength(1);
      return report.attempts[0];
    }
    const original = await getAttempt();
    const reason = "Sentetik inceleme gerekçesi " + randomUUID();
    const decision = { status: "reviewed", outcome: "follow_up", reason: `  ${reason}  ` };
    expect((await student.patch(reviewPath, { headers, data: decision })).status()).toBe(403);
    expect((await outsider.patch(reviewPath, { headers, data: decision })).status()).toBe(404);
    expect((await outsider.get(reportPath)).status()).toBe(404);

    const invalidRequests = [
      { ...decision, status: "pending" },
      { ...decision, outcome: "unknown" },
      { ...decision, reason: "   " },
      { ...decision, reason: "x".repeat(1001) },
      { status: "reviewed", outcome: "follow_up" },
      { status: "reviewed", reason },
    ];
    for (const data of invalidRequests) {
      expect((await instructor.patch(reviewPath, { headers, data })).status()).toBe(400);
    }
    expect(await getAttempt()).toEqual(original);

    expect((await instructor.patch(reviewPath, { headers, data: decision })).status()).toBe(204);
    const recorded = await getAttempt();
    expect(recorded).toMatchObject({
      reviewStatus: "reviewed", reviewOutcome: "follow_up", reviewReason: reason,
      status: original.status, score: original.score, riskScore: 5,
    });
    expect(recorded.reviewedAt).toEqual(expect.any(String));
    expect((await instructor.patch(reviewPath, { headers, data: { status: "reviewed" } })).status()).toBe(204);
    expect(await getAttempt()).toEqual(recorded);
    expect((await instructor.patch(reviewPath, {
      headers, data: { status: "pending", expectedStatus: "pending" },
    })).status()).toBe(409);
    expect(await getAttempt()).toEqual(recorded);

    expect((await instructor.patch(reviewPath, {
      headers, data: { status: "reviewed", outcome: "technical_issue", reason },
    })).status()).toBe(204);
    expect(await getAttempt()).toMatchObject({ reviewStatus: "reviewed", reviewOutcome: "technical_issue", reviewReason: reason });

    const publicViews = await Promise.all([
      instructor.get(reportPath + "/summary"),
      instructor.get(reportPath + ".csv"),
      student.get(sessionPath),
      student.get("/api/results"),
    ]);
    for (const response of publicViews) {
      expect(response.status(), new URL(response.url()).pathname).toBe(200);
      const contents = await response.text();
      expect(contents).not.toContain(reason);
      expect(contents).not.toMatch(/reviewOutcome|reviewReason|reviewedAt/);
    }

    expect((await instructor.patch(reviewPath, { headers, data: { status: "pending" } })).status()).toBe(204);
    expect(await getAttempt()).toMatchObject({
      reviewStatus: "pending", reviewOutcome: null, reviewReason: null, reviewedAt: null,
    });
  } finally {
    await Promise.all([instructor.dispose(), outsider.dispose(), student.dispose()]);
  }
});

test("Yönetici eğitmen bağlantılarını görür ve kurumları sürüm denetimiyle günceller", async ({ page, playwright, adminApi, baseURL }) => {
  type InstructorLinks = {
    students: (Pick<Account, "id" | "name" | "email"> & { disabled: boolean; viaGroup: boolean; viaExam: boolean })[];
    institutions: string[];
  };
  const exam = await prepareExam(playwright.request, adminApi, baseURL);
  const outsider = await playwright.request.newContext({ baseURL });
  const userPath = "/api/users/" + exam.instructor.id;
  const linksPath = userPath + "/instructor-links";
  const institutionsPath = linksPath + "/institutions";
  try {
    await login(outsider, exam.otherInstructor);
    const links = await read<InstructorLinks>(await adminApi.get(linksPath));
    expect(links.institutions).toEqual([]);
    expect(links.students).toHaveLength(2);
    expect(links.students).toEqual(expect.arrayContaining(
      [exam.student, exam.finishedStudent].map(({ id, name, email }) => ({
        id, name, email, disabled: false, viaGroup: false, viaExam: true,
      })),
    ));
    expect((await adminApi.get("/api/users/" + exam.student.id + "/instructor-links")).status()).toBe(404);

    const institutions = ["Sentetik eğitim kurumu " + randomUUID()];
    const update = { headers, data: { institutions, expectedInstitutions: links.institutions } };
    expect((await outsider.get(linksPath)).status()).toBe(403);
    expect((await outsider.put(institutionsPath, update)).status()).toBe(403);

    expect(await read<InstructorLinks>(await adminApi.put(institutionsPath, update))).toMatchObject({ institutions });
    expect(await read<InstructorLinks>(await adminApi.get(linksPath))).toMatchObject({ institutions });
    await page.context().addCookies((await adminApi.storageState()).cookies);
    await page.goto("/");
    await page.getByRole("button", { name: "Bağlantıları görüntüle · " + exam.instructor.name, exact: true }).click();
    const directory = page.getByRole("dialog", { name: "Eğitmen bağlantıları" });
    await expect(directory.getByText(institutions[0], { exact: true })).toBeVisible();
    await expect(directory.getByText(exam.student.name, { exact: true })).toBeVisible();
    await expect(directory.getByText(exam.finishedStudent.name, { exact: true })).toBeVisible();

    const stale = { headers, data: { institutions: ["Eski sekmeden gelen değer"], expectedInstitutions: [] } };
    expect((await adminApi.put(institutionsPath, stale)).status()).toBe(409);
    expect(await read<InstructorLinks>(await adminApi.get(linksPath))).toMatchObject({ institutions });
  } finally {
    await outsider.dispose();
  }
});

test("Toplu öğrenci ekleme yöneticiye özeldir ve hatalı grubu kısmen kaydetmez", async ({ playwright, adminApi, baseURL }) => {
  const exam = await prepareExam(playwright.request, adminApi, baseURL);
  const instructor = await playwright.request.newContext({ baseURL });
  const endpoint = "/api/users/students/bulk";
  const first = { name: "Toplu test öğrencisi", email: randomUUID() + "@exam-test.invalid", password: randomUUID() };
  const second = { ...first, name: "İkinci toplu test öğrencisi", email: randomUUID() + "@exam-test.invalid", password: randomUUID() };
  const valid = { headers, data: { students: [first, second] } };
  try {
    await login(instructor, exam.instructor);
    expect((await instructor.post(endpoint, valid)).status()).toBe(403);

    const invalid = { headers, data: { students: [first, { ...second, password: "kısa" }] } };
    expect((await adminApi.post(endpoint, invalid)).status()).toBe(400);
    const largeInvalid = Array.from({ length: 100 }, (_, index) => ({
      name: "Ö".repeat(120),
      email: `bulk-size-${index}-${randomUUID()}@exam-test.invalid`,
      password: index === 99 ? "" : "Ş".repeat(256),
    }));
    const validation = await adminApi.post(endpoint, { headers, data: { students: largeInvalid } });
    expect(validation.status()).toBe(400);
    expect(await validation.json()).toMatchObject({ message: expect.stringContaining("100. satır") });
    const duplicate = { headers, data: { students: [second, { ...first, email: exam.student.email }] } };
    expect((await adminApi.post(endpoint, duplicate)).status()).toBe(409);

    type User = Pick<Account, "email" | "name"> & { role: string };
    async function listedStudents() {
      const users = await read<User[]>(await adminApi.get("/api/users"));
      return users.filter(user => user.email === first.email || user.email === second.email);
    }
    expect(await listedStudents()).toEqual([]);

    const created = await read<{ createdCount: number }>(await adminApi.post(endpoint, valid), 201);
    expect(created).toEqual({ createdCount: 2 });
    const stored = await listedStudents();
    expect(stored).toHaveLength(2);
    expect(stored).toEqual(expect.arrayContaining([first, second].map(({ name, email }) =>
      expect.objectContaining({ name, email, role: "student" }))));
    expect(JSON.stringify(stored)).not.toContain(first.password);
    expect(JSON.stringify(stored)).not.toContain(second.password);
  } finally {
    await instructor.dispose();
  }
});

test("Yönetici Excel satırlarını maskeli tabloda düzenler ve kaydeder", async ({ page, adminApi }) => {
  const id = randomUUID().slice(0, 8);
  const firstEmail = `excel-${id}-1@exam-test.invalid`;
  const secondEmail = `excel-${id}-2@exam-test.invalid`;
  const tsv = [
    "Ad soyad\tParola\tE-posta",
    `Excel test bir ${id}\t${randomUUID()}\t${firstEmail}`,
    `Excel test iki ${id}\t${randomUUID()}\t${firstEmail}`,
  ].join("\r\n");
  await page.context().addCookies((await adminApi.storageState()).cookies);
  await page.setViewportSize({ width: 390, height: 830 });
  await page.goto("/");
  await page.getByRole("button", { name: "Öğrenci tablosunu aç" }).click();
  const dialog = page.getByRole("dialog", { name: "Toplu öğrenci ekle" });
  await dialog.getByRole("textbox", { name: "Excel satırlarını yapıştır" }).evaluate((input, clipboardText) => {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", clipboardText);
    input.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData: transfer }));
  }, tsv);
  await expect(dialog.getByLabel("1. satır Parola")).toHaveAttribute("type", "password");
  await expect(dialog.getByLabel("1. satır E-posta")).toHaveValue(firstEmail);
  const submit = dialog.getByRole("button", { name: "Öğrencileri oluştur" });
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("1. satırda da bulunuyor");
  await dialog.getByLabel("2. satır E-posta").fill(secondEmail);
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("2 öğrenci hesabı oluşturuldu.")).toBeVisible();
  await expect(page.getByText(secondEmail, { exact: true })).toBeVisible();
});

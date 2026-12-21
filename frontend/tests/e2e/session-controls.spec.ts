import { randomUUID } from "node:crypto";
import { expect, test, type APIRequest, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";

const headers = { "X-Exam-Request": "1" };

type Account = { email: string; password: string; name: string };
type Session = { id: string; status: string; currentQuestion: unknown; result: unknown };

async function read<T>(response: Pick<APIResponse, "status" | "url" | "json">, status = 200): Promise<T> {
  expect(response.status(), new URL(response.url()).pathname).toBe(status);
  return response.json() as Promise<T>;
}

async function login(context: APIRequestContext, { email, password }: { email: string; password: string }) {
  const response = await context.post("/api/auth/login", { headers, data: { email, password } });
  expect(response.status()).toBe(200);
}

async function loginPage(page: Page, account: Account) {
  await login(page.request, account);
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Panel menüsü" })).toBeVisible();
}

async function prepareExam(request: APIRequest, baseURL: string | undefined) {
  const email = process.env.TEST_ADMIN_EMAIL ?? process.env.SMOKE_ADMIN_EMAIL;
  const password = process.env.TEST_ADMIN_PASSWORD ?? process.env.SMOKE_ADMIN_PASSWORD;
  if (!email || !password) throw new Error("Yalıtılmış veritabanı için test yönetici hesabı gerekiyor.");

  const id = randomUUID().slice(0, 8);
  const admin = await request.newContext({ baseURL });
  const author = await request.newContext({ baseURL });
  try {
    await login(admin, { email, password });
    async function createAccount(role: "student" | "instructor", label: string): Promise<Account> {
      const account = { email: randomUUID() + "@exam-test.invalid", password: randomUUID(), name: label + " " + id };
      const response = await admin.post("/api/users", { headers, data: { ...account, role } });
      expect(response.status()).toBe(201);
      return account;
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
    await admin.dispose();
  }
}

function isFullscreen(page: Page) {
  return page.evaluate(() => document.fullscreenElement === document.documentElement);
}

test("Sınavı başlatmak tam ekranı ister ve başarısız başlangıçta geri çıkar", async ({ page, playwright, baseURL }) => {
  const exam = await prepareExam(playwright.request, baseURL);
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
  page, browser, playwright, baseURL,
}) => {
  const exam = await prepareExam(playwright.request, baseURL);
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

test("Eşzamanlı teslim ve iptalde yalnızca ilk işlem oturumun sonucunu belirler", async ({ playwright, baseURL }) => {
  const exam = await prepareExam(playwright.request, baseURL);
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

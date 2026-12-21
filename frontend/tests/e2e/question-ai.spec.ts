import { randomUUID } from "node:crypto";
import { test, expect, type APIRequestContext } from "@playwright/test";

const headers = { "X-Exam-Request": "1" };
const accountHeaders = (id: string) => ({ ...headers, "X-Exam-User": id });
const ai = "/api/questions/ai";
const sample = { prompt: "FIFO hangi yapıda kullanılır?", options: ["Yığın", "Kuyruk", "Ağaç", "Küme"], correctIndex: 1 };
const sampleKey = () => "sk-" + randomUUID();

async function login(context: APIRequestContext, email: string, password: string) {
  const result = await context.post("/api/auth/login", { headers, data: { email, password } });
  expect(result.status()).toBe(200);
}

async function setup(admin: APIRequestContext, instructor: APIRequestContext) {
  const email = process.env.TEST_ADMIN_EMAIL ?? process.env.SMOKE_ADMIN_EMAIL;
  const password = process.env.TEST_ADMIN_PASSWORD ?? process.env.SMOKE_ADMIN_PASSWORD;
  if (!email || !password) throw new Error("Yalıtılmış test yöneticisi gerekli.");
  await login(admin, email, password);
  async function create(role: "instructor" | "student") {
    const data = { role, email: randomUUID() + "@exam-test.invalid", password: randomUUID(), name: "Soru testi" };
    const response = await admin.post("/api/users", { headers, data });
    expect(response.status()).toBe(201);
    return { ...data, id: (await response.json()).id as string };
  }
  const owner = await create("instructor");
  await login(instructor, owner.email, owner.password);
  const course = await instructor.post("/api/courses", { headers, data: { name: "Veri yapıları" } });
  expect(course.status()).toBe(201);
  const topic = await instructor.post(`/api/courses/${(await course.json()).id}/topics`, { headers, data: { name: "Kuyruklar" } });
  expect(topic.status()).toBe(201);
  return { owner, create, topicId: (await topic.json()).id as string };
}

test("Yapay zekâ önizlemesi yalnızca seçilen ve düzenlenen soruları kaydeder", async ({ request, page }) => {
  const { owner, topicId, create } = await setup(request, page.request);
  const headers = accountHeaders(owner.id);
  const settings = { topicId, difficulty: "hard", count: 2 };
  for (const count of [0, 11, 2]) {
    const response = await page.request.post(ai + "/generate", { headers, data: { ...settings, count } });
    expect(response.status()).toBe(400);
    expect((await response.json()).message).toContain(count === 2 ? "anahtar" : "1–10");
  }

  // Intercept only generation. Login, key lifecycle, topic selection and import use the real local API.
  await page.route("**/api/questions/ai/generate", async (route) => {
    expect(route.request().postDataJSON()).toEqual(settings);
    await route.fulfill({ json: [sample, { ...sample, prompt: "Kuyruk nasıl çalışır?" }] });
  });
  await page.goto("/");
  await page.getByRole("navigation", { name: "Panel menüsü" }).getByRole("button", { name: "Soru bankası" }).click();
  const trigger = page.getByRole("button", { name: "Yapay zekâ ile üret" });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("OpenAI API anahtarı").fill(sampleKey());
  await dialog.getByRole("button", { name: "Anahtarı kaydet" }).click();
  await expect(dialog.getByText("Anahtar kayıtlı", { exact: true })).toBeVisible();
  expect(await (await page.request.get(ai + "/key", { headers })).json()).toEqual({ configured: true });
  await dialog.getByLabel("Ders ve konu").selectOption(topicId);
  await dialog.getByLabel("Soru sayısı").selectOption("2");
  await dialog.getByLabel("Zorluk").selectOption("hard");
  await dialog.getByRole("button", { name: "2 soru üret" }).click();
  await expect(dialog.getByText("Soruları incele")).toBeVisible();
  expect(await (await page.request.get("/api/questions")).json()).toEqual([]);
  await page.setViewportSize({ width: 375, height: 750 });
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await dialog.getByLabel("2. soruyu ekle").uncheck();
  const edited = "Son giren ilk çıkar ilkesini hangi yapı uygular?";
  await dialog.getByLabel("Soru metni").fill(edited);
  await dialog.getByLabel("Doğru seçenek").selectOption("0");
  await dialog.getByRole("button", { name: "1 soruyu bankaya ekle" }).click();
  await expect(page.getByRole("heading", { name: edited })).toBeVisible();
  const saved = await (await page.request.get("/api/questions")).json();
  expect(saved).toEqual([expect.objectContaining({ topicId, prompt: edited, correctIndex: 0, difficulty: "hard" })]);

  const duplicate = await page.request.post(ai + "/import", {
    headers, data: { ...settings, questions: [sample, { ...sample, prompt: edited }] },
  });
  expect(duplicate.status()).toBe(409);
  expect(await (await page.request.get("/api/questions")).json()).toEqual(saved);
  await trigger.click();
  page.once("dialog", (prompt) => prompt.accept());
  await dialog.getByRole("button", { name: "Kaldır" }).click();
  await expect(dialog.getByLabel("OpenAI API anahtarı")).toBeEmpty();
  expect(await (await page.request.get(ai + "/key", { headers })).json()).toEqual({ configured: false });

  // A second tab replaces the cookie while the first instructor's key form is still open.
  const peer = await create("instructor");
  await login(page.request, peer.email, peer.password);
  await dialog.getByLabel("OpenAI API anahtarı").fill(sampleKey());
  await dialog.getByRole("button", { name: "Anahtarı kaydet" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Açık hesap değişti");
  expect(await (await page.request.get(ai + "/key", { headers: accountHeaders(peer.id) })).json()).toEqual({ configured: false });
});

test("Yapay zekâ erişimi eğitmene özeldir ve kurtarma veya devre dışı bırakma anahtarı temizler",
  async ({ request, page, playwright, baseURL }) => {
    const api = page.request;
    const { owner, create, topicId } = await setup(request, api);
    const headers = accountHeaders(owner.id);
    const other = await playwright.request.newContext({ baseURL });
    try {
      const peer = await create("instructor");
      const student = await create("student");
      await login(other, peer.email, peer.password);
      const data = { topicId, difficulty: "easy", count: 1, questions: [sample] };
      for (const endpoint of ["/generate", "/import"]) {
        expect((await other.post(ai + endpoint, { headers: accountHeaders(peer.id), data })).status()).toBe(404);
      }
      expect((await api.put(ai + "/key", { headers, data: { apiKey: "invalid" } })).status()).toBe(400);
      async function store() {
        const response = await api.put(ai + "/key", { headers, data: { apiKey: sampleKey() } });
        expect(response.status()).toBe(200);
        expect(await response.json()).toEqual({ configured: true });
      }
      await store();
      await store();
      expect(await (await other.get(ai + "/key", { headers: accountHeaders(peer.id) })).json()).toEqual({ configured: false });
      expect((await api.delete(ai + "/key", { headers: accountHeaders(peer.id) })).status()).toBe(409);
      expect(await (await api.get(ai + "/key", { headers })).json()).toEqual({ configured: true });
      await login(other, student.email, student.password);
      for (const context of [request, other]) {
        expect((await context.get(ai + "/key")).status()).toBe(403);
        expect((await context.put(ai + "/key", { headers, data: { apiKey: sampleKey() } })).status()).toBe(403);
        expect((await context.post(ai + "/import", { headers, data })).status()).toBe(403);
      }
      const userPath = "/api/users/" + owner.id;
      const recovery = await request.post(userPath + "/password-recovery", { headers });
      expect(recovery.status()).toBe(200);
      const newPassword = randomUUID();
      const recovered = await api.post("/api/auth/recover", {
        headers, data: { email: owner.email, code: (await recovery.json()).code, newPassword },
      });
      expect(recovered.status()).toBe(204);
      expect((await api.get(ai + "/key")).status()).toBe(401);
      await login(api, owner.email, newPassword);
      expect(await (await api.get(ai + "/key", { headers })).json()).toEqual({ configured: false });
      await store();
      for (const disabled of [true, false]) {
        expect((await request.patch(userPath + "/status", { headers, data: { disabled } })).status()).toBe(200);
      }
      await login(api, owner.email, newPassword);
      expect(await (await api.get(ai + "/key", { headers })).json()).toEqual({ configured: false });
    } finally { await other.dispose(); }
  });

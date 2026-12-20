import { expect, test } from "@playwright/test";

test("Görünüm cihazı izler, elle seçilen tema sekmelerde ve yenilemede korunur", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const root = page.locator("html");
  const picker = page.getByRole("group", { name: "Görünüm" });
  await expect(picker.getByRole("button", { name: "Sistem teması" })).toHaveAttribute("aria-pressed", "true");
  await expect(root).toHaveCSS("color-scheme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveCSS("color-scheme", "light");

  const other = await page.context().newPage();
  await other.goto("/");
  await expect(other.getByRole("heading", { name: "Oturum aç" })).toBeVisible();
  await picker.getByRole("button", { name: "Koyu tema" }).press("Enter");
  await expect(other.locator("html")).toHaveCSS("color-scheme", "dark");
  await page.reload();
  await expect(root).toHaveCSS("color-scheme", "dark");
  await expect(picker.getByRole("button", { name: "Koyu tema" })).toHaveAttribute("aria-pressed", "true");
  await other.getByRole("button", { name: "Açık tema" }).click();
  await expect(root).toHaveCSS("color-scheme", "light");
  await other.close();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveCSS("color-scheme", "light");
  await picker.getByRole("button", { name: "Sistem teması" }).click();
  await expect(root).toHaveCSS("color-scheme", "dark");
});

test("Dar ekranda depolama kapalıyken tema ve parola kontrolleri çalışır", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Access denied", "SecurityError"); } });
  });
  await page.goto("/");
  const password = page.getByLabel("Parola", { exact: true });
  await page.getByLabel("E-posta adresi", { exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(password).toBeFocused();
  await password.fill("deneme");
  await page.getByRole("button", { name: "Parolayı göster" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Koyu tema" }).click();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await expect(password).toHaveValue("deneme");
  await page.getByRole("button", { name: "Parolayı gizle" }).click();
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Parolayı kurtar" }).click();
  await expect(page.getByLabel("Kurtarma kodu")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Oturum açmaya dön" }).click();
  await expect(password).toHaveValue("");
});

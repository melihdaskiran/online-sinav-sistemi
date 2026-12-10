import { defineConfig } from "@playwright/test";

const proxy = new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3077");
if (!["http:", "https:"].includes(proxy.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(proxy.hostname) ||
    proxy.username || proxy.password || proxy.pathname !== "/" || proxy.search || proxy.hash) {
  throw new Error("PLAYWRIGHT_BASE_URL yalıtılmış yerel test arayüzünü göstermeli.");
}

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: "line",
  use: {
    baseURL: proxy.origin,
    browserName: "chromium",
    actionTimeout: 15_000,
    serviceWorkers: "block",
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined },
  },
});

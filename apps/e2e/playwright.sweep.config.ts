import { defineConfig, devices } from "@playwright/test";

/*
 * Separate from playwright.config.ts because it points at any running copy of
 * the app (SWEEP_URL) instead of starting its own, and it writes a picture book
 * rather than only a verdict. Nothing it does changes any data except the
 * offline check, which books one part out and puts it back.
 */
const chromiumExecutable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?.trim();

export default defineConfig({
  testDir: "./sweep",
  testMatch: "*.spec.ts",
  workers: Number(process.env.SWEEP_WORKERS ?? "3"),
  fullyParallel: true,
  retries: 0,
  reporter: "list",
  outputDir: "sweep-output/.test-results",
  globalSetup: "./sweep/global-setup.ts",
  globalTeardown: "./sweep/global-teardown.ts",
  use: {
    ...devices["Desktop Chrome"],
    ...(chromiumExecutable === undefined || chromiumExecutable.length === 0
      ? {}
      : { launchOptions: { executablePath: chromiumExecutable } }),
  },
  projects: [{ name: "desktop" }, { name: "mobile" }],
});

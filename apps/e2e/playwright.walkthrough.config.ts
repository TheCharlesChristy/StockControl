import { defineConfig, devices } from "@playwright/test";

/*
 * Separate from playwright.config.ts on purpose: the walkthrough is for a
 * person to watch, not a pass/fail gate, and it points at any running copy of
 * the app (WALKTHROUGH_URL) instead of starting its own.
 */
const chromiumExecutable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?.trim();

export default defineConfig({
  testDir: "./walkthrough",
  testMatch: "*.spec.ts",
  /* Desktop and phone run side by side. WALKTHROUGH_WORKERS=1 runs them one after the other. */
  workers: Number(process.env.WALKTHROUGH_WORKERS ?? "2"),
  retries: 0,
  reporter: "list",
  outputDir: "walkthrough-output/.test-results",
  use: {
    ...devices["Desktop Chrome"],
    ...(chromiumExecutable === undefined || chromiumExecutable.length === 0
      ? {}
      : { launchOptions: { executablePath: chromiumExecutable } }),
  },
  projects: [{ name: "desktop" }, { name: "mobile" }],
});

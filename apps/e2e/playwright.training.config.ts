import { defineConfig } from "@playwright/test";

/*
 * Separate from playwright.config.ts on purpose, like the walkthrough's: these
 * record videos for people to watch and point at any running copy of the app
 * (TRAINING_URL), so they are not a pass/fail gate and not part of CI. Each
 * video opens its own browser, because the camera picture is a launch setting.
 */
export default defineConfig({
  testDir: "./training",
  testMatch: "*.spec.ts",
  workers: 1,
  retries: 0,
  reporter: "list",
  outputDir: "training-output/.test-results",
});

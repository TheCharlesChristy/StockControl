import { chromium } from "@playwright/test";

import { settings } from "./config.js";
import { clearLocks } from "./lanes.js";
import { Prep } from "./prep.js";
import { tidyTrainingJobs, tidyTrainingVans } from "./scenes.js";

/*
 * Runs once, before any video starts. Sweeping up old "Training" jobs and vans here, and not in each
 * scene, is what lets videos be recorded at the same time: a sweep inside a scene would close the job
 * a video recorded alongside it had just made.
 */
export default async function globalSetup(): Promise<void> {
  clearLocks();
  const executable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?.trim();
  const browser = await chromium.launch(
    executable === undefined || executable === "" ? {} : { executablePath: executable },
  );
  try {
    const office = await Prep.signIn(browser, "office");
    await tidyTrainingJobs(office);
    await tidyTrainingVans(office);
    await office.close();
  } finally {
    await browser.close();
  }
  console.log(`Recording up to ${String(settings.workers)} videos at a time.`);
}

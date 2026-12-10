import { test } from "@playwright/test";

import { settings } from "./config.js";
import { videos } from "./videos/index.js";

/*
 * One test per video, so `pnpm training -g engineer-book-out` records just that
 * one. A video that fails is not written at all: a recording that does not match
 * its narration is worse than none.
 */
test.describe.configure({ mode: "default" });

for (const video of videos) {
  test(`${video.id}: ${video.title}`, async () => {
    test.skip(
      video.requiresAi && !settings.ai,
      "This video makes a paid AI call and TRAINING_AI is 0.",
    );
    test.setTimeout(15 * 60_000);
    await video.record();
  });
}

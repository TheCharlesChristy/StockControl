import { test } from "@playwright/test";

import { settings } from "./config.js";
import { videos } from "./videos/index.js";

/*
 * One test per video, so `pnpm training -g engineer-book-out` records just that
 * one. A video that fails is not written at all: a recording that does not match
 * its narration is worse than none.
 */
test.describe.configure({ mode: "parallel" });

/*
 * Videos that need an engineer can only run two at a time, so they are dealt out alternately with the
 * rest. Listed in one block they would fill every worker and leave most of them waiting.
 */
const needEngineer = videos.filter((video) => video.usesEngineer);
const others = videos.filter((video) => !video.usesEngineer);
const ordered = needEngineer.flatMap((video, index) =>
  others[index] === undefined ? [video] : [video, others[index]],
);
ordered.push(...others.slice(needEngineer.length));

for (const video of ordered) {
  test(`${video.id}: ${video.title}`, async () => {
    test.skip(
      video.requiresAi && !settings.ai,
      "This video makes a paid AI call and TRAINING_AI is 0.",
    );
    test.setTimeout(15 * 60_000);
    await video.record();
  });
}

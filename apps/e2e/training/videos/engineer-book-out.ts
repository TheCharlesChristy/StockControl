import { expect } from "@playwright/test";

import { defineVideo, type Scene } from "../runner.js";
import {
  assignJob,
  createJob,
  ownId,
  stockedItem,
  trainingName,
  type StockedItem,
  type TrainingJob,
} from "../scenes.js";

interface BookOutScene extends Scene {
  readonly item: StockedItem;
  readonly job: TrainingJob;
}

export const engineerBookOut = defineVideo<BookOutScene>({
  id: "engineer-book-out",
  title: "Book stock out to a job",
  role: "Engineer",
  roleKey: "engineer",
  viewport: "phone",
  summary: "Scan a barcode, choose the job, set how many, and book it out.",
  startPath: "/dashboard",
  setup: async (as) => {
    const office = await as("office");
    const engineer = await as("engineer");
    const item = await stockedItem(office, { barcode: true });
    const job = await createJob(office, trainingName("Oak Street kitchen"), "Training Customer");
    await assignJob(office, job.id, await ownId(engineer));
    return {
      item,
      job,
      camera: { code: item.barcode ?? "", name: item.name, reference: item.reference },
    };
  },
  run: async (rec, { item, job }) => {
    const { page } = rec;
    const scan = page.getByRole("button", { name: "Scan an item" });
    const panel = page.getByRole("dialog").getByText(item.name);

    await rec.say(
      "This is how you book stock out of the store and onto a job, using your phone. It only takes a few seconds.",
    );
    await rec.say(
      "Start with the round scan button in the middle of the bar along the bottom. It is there on every page.",
      async () => {
        await rec.spotlight(scan, 1600);
        await rec.tap(scan);
      },
    );
    await rec.say(
      "Hold the phone so the barcode on the box or the shelf label is inside the frame. There is nothing else to press.",
      async () => {
        await expect(panel).toBeVisible({ timeout: 20_000 });
      },
    );
    await rec.say(
      "StockControl has found the part. It shows what it is, and how many are in the store.",
      async () => {
        await rec.spotlight(page.getByRole("dialog").getByText(item.reference).first(), 2400);
      },
    );
    await rec.say(
      "Now choose the job it is for. Your own jobs are listed first. If yours is not there, press Find another job.",
      async () => {
        /*
         * Only three of the engineer's own jobs are offered as buttons, and the
         * demo data already gives them three. A job that is not one of the
         * three is found the way the narration says: Find another job.
         */
        const chip = page.getByRole("button", { name: job.name });
        if (await chip.isVisible()) {
          await rec.tap(chip);
        } else {
          await rec.tap(page.getByRole("button", { name: "Find another job" }));
          await rec.type(page.getByLabel("Find a job"), job.number);
          await rec.tap(
            page
              .getByRole("list", { name: "Matching jobs" })
              .getByRole("button", { name: new RegExp(job.number) }),
          );
        }
      },
    );
    await rec.say(
      "Set how many you are taking. Use the plus and minus buttons, or type the number.",
      async () => {
        const more = page.getByRole("button", { name: "One more" });
        await rec.tap(more);
        await rec.tap(more);
        await rec.tap(more);
      },
    );
    await rec.say(
      "Check the store it says you are taking them from. Then press Book out.",
      async () => {
        await rec.spotlight(page.getByRole("combobox", { name: /Take it from/ }), 1800);
        await rec.tap(page.getByRole("button", { name: /^Book out 4 to/ }));
      },
    );
    await rec.say(
      "Done. The stock now shows against the job. If you pressed the wrong thing, you have thirty seconds to undo it.",
      async () => {
        await expect(page.getByRole("button", { name: /Undo/ })).toBeVisible();
      },
    );
  },
});

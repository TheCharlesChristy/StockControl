import { defineVideo, type Scene } from "../runner.js";
import {
  assignJob,
  bookOut,
  createJob,
  ownId,
  stockedItems,
  trainingName,
  type StockedItem,
  type TrainingJob,
} from "../scenes.js";

interface FinishScene extends Scene {
  readonly items: readonly StockedItem[];
  readonly job: TrainingJob;
}

export const engineerFinishJob = defineVideo<FinishScene>({
  id: "engineer-finish-job",
  title: "Finish a job",
  role: "Engineer",
  roleKey: "engineer",
  viewport: "phone",
  summary: "Say what was used and what is going back, then hand the job to the office.",
  startPath: "/jobs",
  setup: async (as) => {
    const office = await as("office");
    const engineer = await as("engineer");
    const items = await stockedItems(office, 2);
    const job = await createJob(office, trainingName("Park Lane boiler swap"), "Training Customer");
    await assignJob(office, job.id, await ownId(engineer));
    for (const item of items) {
      await bookOut(office, job, item, 10);
    }
    return { items, job };
  },
  run: async (rec, { items, job }) => {
    const { page } = rec;
    await rec.say(
      "When the work is done, you finish the job in the app. The office then checks it and closes it. This is how.",
    );
    await rec.say("Open the job.", async () => {
      await rec.tap(
        page
          .getByRole("main")
          .getByRole("link", { name: new RegExp(job.number) })
          .first(),
      );
      await page.waitForURL(/\/jobs\/[0-9a-f-]+$/);
    });
    await rec.say("Open On site, and press I've finished this job at the bottom.", async () => {
      await rec.tap(page.getByRole("tab", { name: /^On site/ }));
      await rec.tap(page.getByRole("button", { name: "I've finished this job" }));
    });
    await rec.say(
      "StockControl lists every part that was taken to the site. For each one, say how many you used, and how many you are taking back.",
      async () => {
        await page.waitForTimeout(500);
      },
    );
    await rec.say("For the first part, we used eight, and we are taking two back.", async () => {
      const dialog = page.getByRole("dialog");
      const used = dialog.getByLabel(/^Used/);
      const back = dialog.getByLabel(/^Bring back/);
      await rec.type(used.nth(0), "8");
      await rec.type(back.nth(0), "2");
    });
    await rec.say("For the second part, we used all ten.", async () => {
      const dialog = page.getByRole("dialog");
      await rec.type(dialog.getByLabel(/^Used/).nth(1), "10");
    });
    await rec.say(
      "Because some parts are going back, it asks where you are putting them. Choose the shelf or store you are taking them to.",
      async () => {
        const dialog = page.getByRole("dialog");
        await rec.tap(dialog.getByRole("combobox", { name: /Put it back into/ }));
        await rec.tap(
          page.getByRole("option", { name: new RegExp(items[0]?.locationName ?? "") }).first(),
        );
      },
    );
    await rec.say(
      "Anything you do not mention is left on site, and the line at the bottom tells you how many that is.",
      async () => {
        await page.waitForTimeout(400);
      },
    );
    await rec.say("Press Next to check what you have said.", async () => {
      await rec.tap(page.getByRole("dialog").getByRole("button", { name: "Next" }));
    });
    await rec.say(
      "This is your last chance to change it. When you press Finish job, the stock figures are updated, and this cannot be undone from here.",
      async () => {
        await page.waitForTimeout(400);
      },
    );
    await rec.say("Press Finish job.", async () => {
      await rec.tap(page.getByRole("dialog").getByRole("button", { name: "Finish job" }));
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    });
    await rec.say(
      "The job now says it is waiting to be checked. The office will look it over and close it.",
      async () => {
        await rec.scroll(-400);
      },
    );
  },
});

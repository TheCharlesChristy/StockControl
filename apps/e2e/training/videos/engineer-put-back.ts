import { defineVideo, type Scene } from "../runner.js";
import {
  assignJob,
  bookOut,
  createJob,
  ownId,
  stockedItem,
  trainingName,
  type StockedItem,
  type TrainingJob,
} from "../scenes.js";

interface PutBackScene extends Scene {
  readonly item: StockedItem;
  readonly job: TrainingJob;
}

export const engineerPutBack = defineVideo<PutBackScene>({
  id: "engineer-put-back",
  title: "Put unused stock back",
  role: "Engineer",
  roleKey: "engineer",
  viewport: "phone",
  summary: "Return parts you did not use from a job to a store.",
  startPath: "/jobs",
  setup: async (as) => {
    const office = await as("office");
    const engineer = await as("engineer");
    const item = await stockedItem(office, { barcode: false });
    const job = await createJob(office, trainingName("Maple Road bathroom"), "Training Customer");
    await assignJob(office, job.id, await ownId(engineer));
    await bookOut(office, job, item, 10);
    return { item, job };
  },
  run: async (rec, { item, job }) => {
    const { page } = rec;
    await rec.say(
      "Sometimes you take more than you need. This video shows how to put the extra parts back, so the stock figures stay right.",
    );
    await rec.say("Open the job you took them for.", async () => {
      await rec.tap(
        page
          .getByRole("main")
          .getByRole("link", { name: new RegExp(job.number) })
          .first(),
      );
      await page.waitForURL(/\/jobs\/[0-9a-f-]+$/);
    });
    await rec.say(
      "This is the stock list for the job. Each line shows what has been set aside, and what is on site now: everything taken to the job and not yet used up.",
      async () => {
        await rec.scroll(900);
        await rec.spotlight(page.getByRole("list", { name: "Job stock" }), 2600);
      },
    );
    await rec.say(
      "Find the part you have left over. Press the three dots on its line, then Bring back to the store.",
      async () => {
        await rec.tap(page.getByRole("button", { name: /^More for / }).first());
        await rec.tap(page.getByRole("menuitem", { name: "Bring back to the store" }));
      },
    );
    await rec.say(
      "Type how many are going back. It starts with all of them, so change it if only some are.",
      async () => {
        const dialog = page.getByRole("dialog");
        await dialog.getByLabel("How many").fill("");
        await rec.type(dialog.getByLabel("How many"), "6");
      },
    );
    await rec.say(
      "Then choose where you are putting them. Pick the shelf or store you are actually standing at.",
      async () => {
        await rec.tap(page.getByRole("dialog").getByRole("combobox", { name: /Put it back into/ }));
        await rec.tap(page.getByRole("option", { name: new RegExp(item.locationName) }).first());
      },
    );
    await rec.say("Press Bring back.", async () => {
      await rec.tap(
        page.getByRole("dialog").getByRole("button", { name: "Bring back", exact: true }),
      );
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    });
    await rec.say(
      "The job now shows four left at the site, and the six are back in stock for the next person.",
      async () => {
        await rec.spotlight(page.getByRole("list", { name: "Job stock" }), 2600);
      },
    );
  },
});

import type { Locator } from "@playwright/test";

import { defineVideo, type Scene } from "../runner.js";
import {
  askForStock,
  assignJob,
  bookOut,
  createJob,
  finishJob,
  ownId,
  stockedItems,
  trainingName,
  type StockedItem,
  type TrainingJob,
} from "../scenes.js";

interface RequestsScene extends Scene {
  readonly items: readonly StockedItem[];
  readonly job: TrainingJob;
  readonly requestJob: TrainingJob;
}

export const officeRequestsAndSignOff = defineVideo<RequestsScene>({
  id: "office-requests-and-sign-off",
  title: "Answer stock requests and sign off a finished job",
  role: "Office",
  roleKey: "office",
  viewport: "desktop",
  summary:
    "Approve or reject what the team asks for, then check and close a job an engineer has finished.",
  startPath: "/dashboard",
  setup: async (as) => {
    const office = await as("office");
    const engineer = await as("engineer");
    const engineerId = await ownId(engineer);
    const items = await stockedItems(office, 3);
    const requestJob = await createJob(
      office,
      trainingName("Elm Court extension"),
      "Training Customer",
    );
    const job = await createJob(office, trainingName("Station Road rewire"), "Training Customer", {
      tidy: false,
    });
    await assignJob(office, requestJob.id, engineerId);
    await assignJob(office, job.id, engineerId);
    const [first, second, third] = items;
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error("Three parts are needed to set this scene.");
    }
    await askForStock(engineer, requestJob, first, 20, "Training request: running short on site.");
    await askForStock(
      engineer,
      requestJob,
      second,
      500,
      "Training request: for the whole next phase.",
    );
    await bookOut(office, job, third, 10);
    await finishJob(engineer, job, [{ item: third, used: 8, putBack: 2 }]);
    return { items, job, requestJob };
  },
  run: async (rec, { items, job, requestJob }) => {
    const { page } = rec;
    const [first, second] = items;
    const waiting = (item: StockedItem | undefined): Locator =>
      page
        .getByRole("listitem")
        .filter({ hasText: item?.reference ?? "" })
        .filter({ hasText: requestJob.number });

    await rec.say(
      "This video shows two jobs the office does most days: answering the team's requests for stock, and checking and closing jobs that engineers have finished.",
    );
    await rec.say(
      "Open Jobs from the menu, then the Requests tab. The number beside it, and on Home, is how many are waiting for you.",
      async () => {
        await rec.tap(page.getByRole("link", { name: /^Jobs/ }).first());
        await rec.tap(page.getByRole("tab", { name: /^Requests/ }));
        await page.waitForURL(/\/requests$/);
      },
    );
    await rec.say(
      "Each request says who asked, what for, how many, and which job. Read the note, if there is one.",
      async () => {
        await rec.spotlight(waiting(first).first(), 3200);
      },
    );
    await rec.say("This one is reasonable, so press Approve.", async () => {
      await rec.tap(waiting(first).getByRole("button", { name: "Approve" }));
    });
    await rec.say(
      "You can approve fewer than they asked for, by changing the quantity. Because it names a job, approving it sets the stock aside for that job.",
      async () => {
        await rec.spotlight(page.getByRole("dialog").getByLabel("Quantity to approve"), 3000);
      },
    );
    await rec.say("Press Approve again to confirm.", async () => {
      await rec.tap(page.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }));
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    });
    await rec.say("This second request is for far more than we hold. Press Reject.", async () => {
      await rec.tap(waiting(second).getByRole("button", { name: "Reject" }));
    });
    await rec.say(
      "Always say why. The engineer will see your reason, so they are not left guessing.",
      async () => {
        await rec.type(
          page.getByRole("dialog").getByLabel("Why reject this request?"),
          "That is more than we hold. Ask for half now and the rest next week.",
        );
      },
    );
    await rec.say("Press Reject.", async () => {
      await rec.tap(page.getByRole("dialog").getByRole("button", { name: "Reject", exact: true }));
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    });
    await rec.say("Now for finished jobs. Open the Jobs tab.", async () => {
      await rec.tap(page.getByRole("tab", { name: "Jobs", exact: true }));
      await page.waitForURL(/\/jobs$/);
    });
    await rec.say("Search for the job, by its number or the customer.", async () => {
      await rec.type(page.getByLabel("Search jobs"), job.number);
      await page.waitForTimeout(1200);
    });
    await rec.say(
      "A job an engineer has finished says Waiting for the office. Open it.",
      async () => {
        await rec.tap(page.getByRole("link", { name: new RegExp(job.number) }).first());
        await page.waitForURL(/\/jobs\/[0-9a-f-]+$/);
      },
    );
    await rec.say(
      "Check what the engineer reported. It says how many of each part were used, and how many went back to a store.",
      async () => {
        await rec.scroll(450);
        await rec.scroll(-450);
      },
    );
    await rec.say(
      "If it looks right, press Sign off and close. The job is closed and the costs are fixed. If it looks wrong, use Send back, and say what needs checking.",
      async () => {
        await rec.spotlight(page.getByRole("button", { name: "Sign off and close" }).first(), 3500);
      },
    );
    await rec.say("Press Sign off and close.", async () => {
      await rec.tap(page.getByRole("button", { name: "Sign off and close" }).first());
      const dialog = page.getByRole("dialog");
      if (await dialog.isVisible().catch(() => false)) {
        await page.waitForTimeout(1200);
        await rec.tap(dialog.getByRole("button", { name: /Sign off|Close|Confirm/ }).last());
        await dialog.waitFor({ state: "hidden" });
      }
    });
    await rec.say(
      "The job is now closed. You can reopen it later, if something turns up.",
      async () => {
        await rec.scroll(-300);
      },
    );
  },
});

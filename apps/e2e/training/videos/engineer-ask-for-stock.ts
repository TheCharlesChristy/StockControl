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

interface AskScene extends Scene {
  readonly item: StockedItem;
  readonly job: TrainingJob;
}

export const engineerAskForStock = defineVideo<AskScene>({
  id: "engineer-ask-for-stock",
  title: "Ask the office for stock",
  role: "Engineer",
  roleKey: "engineer",
  viewport: "phone",
  summary: "Find a part and ask the office for more of it for a job.",
  startPath: "/dashboard",
  setup: async (as) => {
    const office = await as("office");
    const engineer = await as("engineer");
    const item = await stockedItem(office, { barcode: false });
    const job = await createJob(office, trainingName("High Street shopfront"), "Training Customer");
    await assignJob(office, job.id, await ownId(engineer));
    return { item, job };
  },
  run: async (rec, { item, job }) => {
    const { page } = rec;
    await rec.say(
      "If you run short of something, you do not need to ring the office. Ask for it in the app. This video shows how.",
    );
    await rec.say("First find the part. Search for its name or its code.", async () => {
      await rec.tap(
        page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Stock" }),
      );
      await rec.type(page.getByLabel("Search inventory"), item.reference);
      await page.waitForTimeout(1200);
    });
    await rec.say("Press the part to open it.", async () => {
      await rec.tap(page.locator('main a[href^="/inventory/"]').first());
      await page.waitForURL(/\/inventory\/[0-9a-f-]+$/);
    });
    await rec.say(
      "Here you can see where it is kept and how many there are. Press Request stock.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "Request stock" }));
      },
    );
    await rec.say(
      "Say where you will use it. Start typing the job number or the customer, and choose the job from the list.",
      async () => {
        const dialog = page.getByRole("dialog");
        await rec.type(dialog.getByRole("combobox", { name: /Where will you use it/ }), job.number);
        await rec.tap(page.getByRole("option").first());
      },
    );
    await rec.say("Type how many you need.", async () => {
      const quantity = page.getByRole("dialog").getByLabel(/^Quantity of/);
      await quantity.fill("");
      await rec.type(quantity, "12");
    });
    await rec.say("You can add a note, for example when you need them by.", async () => {
      await rec.type(
        page.getByRole("dialog").getByLabel("Note (optional)"),
        "Needed on site by Thursday morning.",
      );
    });
    await rec.say(
      "Press Send request. The office is told straight away, and you will be notified when they answer.",
      async () => {
        await rec.tap(page.getByRole("dialog").getByRole("button", { name: /^Send request/ }));
        await page.getByRole("dialog").waitFor({ state: "hidden" });
      },
    );
  },
});

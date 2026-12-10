import { defineVideo, type Scene } from "../runner.js";
import {
  createVan,
  ownId,
  stockedItems,
  trainingName,
  type StockedItem,
  type TrainingVan,
} from "../scenes.js";

interface CountScene extends Scene {
  readonly van: TrainingVan;
  readonly parts: readonly StockedItem[];
}

export const officeStockCount = defineVideo<CountScene>({
  id: "office-stock-count",
  title: "Run a stock count",
  role: "Office",
  roleKey: "office",
  viewport: "desktop",
  summary:
    "Start a count of a store or van, review the differences when it has been counted, and post them.",
  startPath: "/stocktakes",
  setup: async (as) => {
    const office = await as("office");
    const engineer = await as("engineer");
    const parts = await stockedItems(office, 3);
    const van = await createVan(office, await ownId(engineer), trainingName("count van"), parts);
    return { van, parts };
  },
  run: async (rec, { van, parts }) => {
    const { page } = rec;

    await rec.say(
      "A stock count checks what is really on the shelves, or in a van, against what StockControl thinks is there. This video shows a whole count, from start to finish.",
    );
    await rec.say("Press Start a count.", async () => {
      await rec.tap(page.getByRole("button", { name: "Start a count" }).first());
    });
    await rec.say("Choose the store or the van to count.", async () => {
      const dialog = page.getByRole("dialog");
      await rec.tap(dialog.getByRole("combobox", { name: "Store or van" }));
      await rec.tap(page.getByRole("option", { name: new RegExp(van.name) }).first());
    });
    await rec.say("Press Start counting.", async () => {
      await rec.tap(page.getByRole("dialog").getByRole("button", { name: "Start counting" }));
      await page.waitForURL(/\/stocktakes\/[0-9a-f-]+$/);
    });
    await rec.say(
      "This is the list of parts to count. Whoever counts is not shown the figure the system expects, so the count is honest. For a van, the engineer counts it on their phone. We will skip ahead to when they have finished.",
      async () => {
        await rec.spotlight(page.getByRole("list", { name: "Parts to count" }), 3000);
        const id = /\/stocktakes\/([0-9a-f-]+)$/u.exec(page.url())?.[1];
        if (id === undefined) {
          throw new Error("The count's address was not recognised.");
        }
        const engineer = await rec.as("engineer");
        try {
          /* One part is two short, so the review has something to show. */
          for (const [index, part] of parts.entries()) {
            const counted = [16, 22, 32][index] ?? 0;
            await engineer.api("PUT", `/stocktakes/${id}/lines/${part.id}`, {
              quantity: String(counted),
            });
          }
          await engineer.api("POST", `/stocktakes/${id}/finish`);
        } finally {
          await engineer.close();
        }
        await page.reload();
        await rec.settle();
      },
    );
    await rec.say(
      "Now it is ready for review. You can see what was expected, what was counted, and the difference. Look at anything that is not zero, and decide whether the count or the system is wrong.",
      async () => {
        await rec.spotlight(
          page.getByRole("table").or(page.getByText("Expected").first()).first(),
          3500,
        );
      },
    );
    await rec.say(
      "If a count looks wrong, press Count again and the part goes back to be recounted. Parts that match are hidden, and you can show them if you want to see them.",
      async () => {
        await page.waitForTimeout(400);
      },
    );
    await rec.say(
      "When you are happy, press Post. The person who did the counting cannot post it, so somebody else always checks it.",
      async () => {
        await rec.tap(page.getByRole("button", { name: /^Post / }));
      },
    );
    await rec.say(
      "Add a note saying why, and confirm. Each difference becomes an adjustment in the stock records, with your name on it.",
      async () => {
        await rec.type(page.getByRole("dialog").getByLabel("Note (optional)"), "Monthly van count");
        await rec.tap(
          page
            .getByRole("dialog")
            .getByRole("button", { name: /^(Post|Close the count)$/ })
            .last(),
        );
        await page.getByRole("dialog").waitFor({ state: "hidden" });
      },
    );
  },
});

import { defineVideo, type Scene } from "../runner.js";
import { createVan, ownId, stockedItems, trainingName, type TrainingVan } from "../scenes.js";

interface CountScene extends Scene {
  readonly van: TrainingVan;
}

export const engineerStockCount = defineVideo<CountScene>({
  id: "engineer-stock-count",
  title: "Count the stock in your van",
  role: "Engineer",
  roleKey: "engineer",
  viewport: "phone",
  summary: "Count what is in your van when the office asks, and hand the count in.",
  startPath: "/dashboard",
  setup: async (as) => {
    const office = await as("office");
    const engineer = await as("engineer");
    const parts = await stockedItems(office, 4);
    const van = await createVan(office, await ownId(engineer), trainingName("van"), parts);
    await office.api("POST", "/stocktakes", { locationId: van.id });
    return { van };
  },
  run: async (rec) => {
    const { page } = rec;
    await rec.say(
      "Now and then the office will ask you to count the stock in your van. This video shows how to do it.",
    );
    await rec.say("Press My van at the bottom of the screen, then Counts.", async () => {
      await rec.tap(
        page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My van" }),
      );
      await rec.tap(page.getByRole("tab", { name: "Counts" }));
      await page.waitForURL(/\/stocktakes$/);
    });
    await rec.say(
      "When a count has been asked for, it appears here. Press it to start.",
      async () => {
        await rec.tap(page.getByRole("list", { name: "Stock counts" }).getByRole("link").first());
        await page.waitForURL(/\/stocktakes\/[0-9a-f-]+$/);
      },
    );
    await rec.say(
      "You are not shown what the system thinks is in the van. That is on purpose. Count what you can actually see.",
      async () => {
        await rec.spotlight(page.getByRole("alert").first(), 3200);
      },
    );
    await rec.say(
      "Press a part, and type how many you have. If there are none, type zero.",
      async () => {
        const parts = page.getByRole("list", { name: "Parts to count" }).getByRole("button");
        await rec.tap(parts.first());
        const dialog = page.getByRole("dialog");
        await rec.type(dialog.getByLabel("Quantity"), "15");
      },
    );
    await rec.say("Press Save count.", async () => {
      await rec.tap(page.getByRole("dialog").getByRole("button", { name: "Save count" }));
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    });
    await rec.say(
      "Do the same for each part on the list. The bar at the top shows how far you have got.",
      async () => {
        const parts = page
          .getByRole("list", { name: "Parts to count" })
          .getByRole("button", { name: /not counted/ });
        const numbers = ["24", "30", "9"];
        for (const number of numbers) {
          await rec.tap(parts.first());
          const dialog = page.getByRole("dialog");
          await rec.type(dialog.getByLabel("Quantity"), number);
          await rec.tap(dialog.getByRole("button", { name: "Save count" }));
          await dialog.waitFor({ state: "hidden" });
        }
      },
    );
    await rec.say(
      "If there is something in the van that is not on the list, press Add a part that is not on the list.",
      async () => {
        await rec.spotlight(
          page.getByRole("button", { name: "Add a part that is not on the list" }),
          2600,
        );
      },
    );
    await rec.say(
      "When every part is counted, press Finish counting. The office will look at any differences and put them right.",
      async () => {
        await rec.scroll(400);
        await rec.tap(page.getByRole("button", { name: "Finish counting" }).first());
        const dialog = page.getByRole("dialog");
        if (await dialog.isVisible().catch(() => false)) {
          await page.waitForTimeout(1200);
          await rec.tap(dialog.getByRole("button", { name: "Finish counting" }));
          await dialog.waitFor({ state: "hidden" });
        }
      },
    );
  },
});

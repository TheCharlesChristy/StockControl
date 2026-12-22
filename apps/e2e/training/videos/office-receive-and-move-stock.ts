import { expect } from "@playwright/test";

import { defineVideo } from "../runner.js";
import { trainingName } from "../scenes.js";

export const officeReceiveAndMoveStock = defineVideo({
  id: "office-receive-and-move-stock",
  title: "Add a part, receive stock, move it and correct a count",
  role: "Office",
  roleKey: "office",
  viewport: "desktop",
  summary: "Create a part, book a delivery in, move some between stores, and correct a count.",
  startPath: "/inventory",
  run: async (rec) => {
    const { page } = rec;
    const name = trainingName("fitting");

    await rec.say(
      "This video shows how to add a new part to StockControl, how to book stock in, how to move it between stores, and how to correct a count that is wrong.",
    );
    await rec.say(
      "This is the Inventory page. It lists every part, and how many there are. You can search it by name, by code or by part number.",
      async () => {
        await rec.type(page.getByLabel("Search inventory"), "cable");
        await page.waitForTimeout(1200);
        await page.getByLabel("Search inventory").fill("");
      },
    );
    await rec.say("To add a part that is not here yet, press New part.", async () => {
      await rec.tap(page.getByRole("button", { name: "New part" }));
    });
    await rec.say(
      "Give it a name that your team will recognise, and say what you count it in. Each, metres, litres, or boxes.",
      async () => {
        const dialog = page.getByRole("dialog");
        await rec.type(dialog.getByRole("textbox", { name: "Name", exact: true }), name);
        await rec.type(dialog.getByRole("textbox", { name: "Unit", exact: true }), "each");
      },
    );
    await rec.say("Press Create part.", async () => {
      await rec.tap(page.getByRole("dialog").getByRole("button", { name: "Create part" }));
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    });
    await rec.say("Search for it, and open it.", async () => {
      await rec.type(page.getByLabel("Search inventory"), name);
      await page.waitForTimeout(1200);
      await rec.tap(
        page
          .getByRole("table", { name: "Inventory" })
          .locator("tbody tr")
          .first()
          .getByRole("button"),
      );
      await rec.tap(page.getByRole("link", { name: /^Open / }));
      await page.waitForURL(/\/inventory\/[0-9a-f-]+$/);
    });
    await rec.say(
      "This is the part's page. It has no stock yet. When a delivery arrives, press Add stock.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "Add stock", exact: true }));
      },
    );
    await rec.say(
      "Choose the store where you are putting it, and type how many arrived.",
      async () => {
        const dialog = page.getByRole("dialog");
        await rec.tap(dialog.getByRole("combobox", { name: "Location" }));
        await rec.tap(page.getByRole("option").first());
        await rec.type(dialog.getByLabel("Quantity"), "40");
      },
    );
    await rec.say(
      "Press Add stock. The stock is added, and the change is recorded against your name.",
      async () => {
        await rec.tap(
          page.getByRole("dialog").getByRole("button", { name: "Add stock", exact: true }),
        );
        await page.getByRole("dialog").waitFor({ state: "hidden" });
      },
    );
    await rec.say(
      "To move some of it to another store, open More, and choose Move to another store.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "More", exact: true }));
        await rec.tap(page.getByRole("menuitem", { name: "Move to another store", exact: true }));
      },
    );
    await rec.say("Say where it is coming from, where it is going to, and how many.", async () => {
      const dialog = page.getByRole("dialog");
      await rec.tap(dialog.getByRole("combobox", { name: "From location" }));
      await rec.tap(page.getByRole("option").first());
      await rec.tap(dialog.getByRole("combobox", { name: "To location" }));
      await rec.tap(page.getByRole("option").nth(1));
      await rec.type(dialog.getByLabel("Quantity"), "10");
    });
    await rec.say("Press Move stock.", async () => {
      await rec.tap(
        page.getByRole("dialog").getByRole("button", { name: "Move stock", exact: true }),
      );
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    });
    await rec.say(
      "If you count a shelf and find the figure is wrong, do not just change it. Open More again, and choose Fix the count.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "More", exact: true }));
        await rec.tap(page.getByRole("menuitem", { name: "Fix the count", exact: true }));
      },
    );
    await rec.say(
      "Choose the place, type the total you counted, and give a reason. The reason is kept, so the next person knows why the figure changed.",
      async () => {
        const dialog = page.getByRole("dialog");
        await rec.tap(dialog.getByRole("combobox", { name: "Location" }));
        await rec.tap(page.getByRole("option").first());
        await rec.type(dialog.getByLabel("Total counted"), "25");
        await rec.type(dialog.getByLabel("Reason"), "Recount after a delivery");
      },
    );
    await rec.say("Press Save new count.", async () => {
      await rec.tap(
        page.getByRole("dialog").getByRole("button", { name: "Save new count", exact: true }),
      );
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    });
    await rec.say(
      "Everything you have just done is listed lower down this page, with the time and who did it.",
      async () => {
        await rec.scroll(500);
        await expect(
          page.getByRole("heading", { name: /Recent|History|Activity|Movements/i }).first(),
        ).toBeVisible();
        await rec.scroll(400);
      },
    );
  },
});

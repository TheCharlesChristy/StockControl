import { defineVideo, type Scene } from "../runner.js";
import { stockedItem, trainingName, type StockedItem } from "../scenes.js";

interface OrderScene extends Scene {
  readonly part: StockedItem;
}

export const officeOrderAndReceive = defineVideo<OrderScene>({
  id: "office-order-and-receive",
  title: "Order from a supplier and receive the delivery",
  role: "Office",
  roleKey: "office",
  viewport: "desktop",
  summary: "Add a supplier, say what they sell, raise an order, send it, and book the delivery in.",
  startPath: "/purchasing",
  setup: async (as) => ({ part: await stockedItem(await as("office"), { barcode: false }) }),
  run: async (rec, { part }) => {
    const { page } = rec;
    const supplier = trainingName("Supplies");

    await rec.say(
      "This video follows an order from start to finish: add a supplier, order from them, and book in what arrives.",
    );
    await rec.say(
      "Purchasing has your orders, your suppliers, and a list of what is running low. Let us add a supplier first.",
      async () => {
        await rec.tap(page.getByRole("tab", { name: /Suppliers/ }));
      },
    );
    await rec.say("Press New supplier.", async () => {
      await rec.tap(page.getByRole("button", { name: "New supplier" }));
    });
    await rec.say(
      "Type the supplier's name, and a contact if you have one. The email is useful when you send orders.",
      async () => {
        const dialog = page.getByRole("dialog");
        await rec.type(dialog.getByLabel("Supplier name"), supplier);
        await rec.type(dialog.getByLabel("Contact"), "Training Contact");
        await rec.type(dialog.getByLabel("Email"), "orders@example.com");
      },
    );
    await rec.say("Press Save.", async () => {
      await rec.tap(
        page
          .getByRole("dialog")
          .getByRole("button", { name: /Save|Create|Add/ })
          .last(),
      );
      await page.waitForURL(/\/purchasing\/suppliers\//);
    });
    await rec.say(
      "Now tell StockControl which parts this supplier sells. Press Add a part.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "Add a part" }));
      },
    );
    await rec.say(
      "Search for the part, and type the price you usually pay for one. This price is filled in on every order, and you can change it each time.",
      async () => {
        const dialog = page.getByRole("dialog");
        await rec.type(dialog.getByRole("combobox", { name: /Part/ }), part.name);
        await rec.tap(page.getByRole("option").first());
        await rec.type(dialog.getByLabel("Typical price each (£)"), "2.50");
      },
    );
    await rec.say("Press Save.", async () => {
      await rec.tap(page.getByRole("dialog").getByRole("button", { name: "Save" }));
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    });
    await rec.say("Now press New order.", async () => {
      await rec.tap(page.getByRole("button", { name: "New order" }));
    });
    await rec.say(
      "Type how many you want of each part. Then press Create draft order. A draft is not sent to anybody yet.",
      async () => {
        const dialog = page.getByRole("dialog");
        await rec.type(dialog.getByLabel(/^Quantity/).first(), "20");
        await rec.tap(dialog.getByRole("button", { name: "Create draft order" }));
        await page.waitForURL(/\/purchasing\/orders\//);
      },
    );
    await rec.say(
      "Check the lines and the total. When you have sent the order to the supplier, by email or phone, press Mark as sent.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "Mark as sent" }));
      },
    );
    await rec.say(
      "The order now says Sent. When the delivery arrives, press Receive delivery.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "Receive delivery" }));
      },
    );
    await rec.say(
      "Check the quantities against what is actually on the pallet, and choose the store it is going into. If only part of the order arrived, change the numbers, and the rest stays open.",
      async () => {
        await page.waitForTimeout(800);
      },
    );
    await rec.say(
      "Press Receive. The stock is booked in, and the part's last paid price is updated.",
      async () => {
        await rec.tap(
          page
            .getByRole("dialog")
            .getByRole("button", { name: /Receive|Put/ })
            .last(),
        );
        await page.getByRole("dialog").waitFor({ state: "hidden" });
      },
    );
    await rec.say(
      "The order is complete. The invoice from the supplier can be added to it, and that is covered in the next video.",
      async () => {
        await rec.scroll(400);
      },
    );
  },
});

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
      "Buying opens on a board of what needs doing next. It also has your orders, your suppliers, and a list of what is running low. Let us add a supplier first.",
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
      "Search for the part, then enter how many come in the pack and what the whole pack costs before VAT. This supplier sells the part individually, so enter one.",
      async () => {
        const dialog = page.getByRole("dialog");
        await rec.type(dialog.getByRole("combobox", { name: /Part/ }), part.name);
        await rec.tap(page.getByRole("option").first());
        await rec.type(dialog.getByLabel("How many in it"), "1");
        await rec.type(dialog.getByLabel(/^Price for the whole pack/), "2.50");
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
      "Enter the number of packs you want, then press Create draft order. You can check the draft before sending it.",
      async () => {
        const dialog = page.getByRole("dialog");
        await rec.type(dialog.getByLabel(/^Packs of/).first(), "20");
        await rec.tap(dialog.getByRole("button", { name: "Create draft order" }));
        await page.waitForURL(/\/purchasing\/orders\//);
      },
    );
    await rec.say(
      "Check the lines and the total. When you have sent the order to the supplier, by email or phone, press I have sent this order.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "I have sent this order" }));
      },
    );
    await rec.say(
      "The order now says Ordered. When the delivery arrives, press Book in a delivery.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "Book in a delivery" }));
      },
    );
    await rec.say(
      "Choose the store under Put it into, and check how many packs arrived on each line. StockControl converts the packs into stock units. If fewer packs arrived, change the number and the rest stays open.",
      async () => {
        await page.waitForTimeout(800);
      },
    );
    await rec.say(
      "Press Add to stock. The stock is booked in, the order says Some still to come or All delivered, and the part's last paid price is updated.",
      async () => {
        await rec.tap(
          page.getByRole("dialog").getByRole("button", { name: "Add to stock" }).last(),
        );
        await page.getByRole("dialog").waitFor({ state: "hidden" });
      },
    );
    await rec.say(
      "The order is booked in. The invoice from the supplier can be added to it, and that is covered in the next video.",
      async () => {
        await rec.scroll(400);
      },
    );
  },
});

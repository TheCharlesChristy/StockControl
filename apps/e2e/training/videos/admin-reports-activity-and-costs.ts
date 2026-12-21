import { defineVideo } from "../runner.js";

export const adminReportsActivityAndCosts = defineVideo({
  id: "admin-reports-activity-and-costs",
  title: "Reports, the activity log and costs",
  role: "Admin",
  roleKey: "admin",
  viewport: "desktop",
  summary:
    "Find out what stock is worth, what each job used, who changed what, and what StockControl costs.",
  startPath: "/dashboard",
  run: async (rec) => {
    const { page } = rec;

    await rec.say(
      "This video covers three places that answer the question: what is going on? Reports, History, and Costs.",
    );
    await rec.say("Open Reports.", async () => {
      await rec.tap(page.getByRole("link", { name: "Reports", exact: true }));
      await page.waitForURL(/\/reports$/);
    });
    await rec.say(
      "Each report answers one question: what the stock is worth, what each job has used, what gets used, what is running low, and every stock change.",
      async () => {
        await rec.scroll(250);
        await rec.scroll(-250);
      },
    );
    await rec.say("Open the report on what the stock is worth.", async () => {
      await rec.tap(page.getByRole("link", { name: /What the stock is worth/ }).first());
      await page.waitForTimeout(1200);
    });
    await rec.say(
      "It shows what the stock in your stores is worth, using the price you last paid. Every report can be downloaded and opened in a spreadsheet.",
      async () => {
        await rec.scroll(350);
      },
    );
    await rec.say(
      "Go back to Reports, then open History. It is the second tab along the top.",
      async () => {
        /* A report's own page has no tabs, so the way back is the menu. */
        await rec.tap(page.getByRole("link", { name: "Reports", exact: true }).first());
        await rec.tap(page.getByRole("tab", { name: "History" }));
        await page.waitForURL(/\/activity/);
      },
    );
    await rec.say(
      "History lists every stock movement, and who made it. Nothing here can be edited or deleted. A mistake is put right with a new entry, so the original stays visible.",
      async () => {
        await rec.spotlight(
          page.getByRole("heading", { name: "Every change, and who made it" }),
          3200,
        );
      },
    );
    await rec.say(
      "To narrow the list, press Filters, then use the search boxes, or press Last 7 days.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "Filters" }));
        await rec.tap(page.getByRole("button", { name: "Last 7 days" }));
        await page.waitForTimeout(1200);
      },
    );
    await rec.say(
      "The records of who signed in and what they changed are under Admin. The Sign-ins and alerts tab shows sign-ins, failed attempts, and changes to people's access.",
      async () => {
        await rec.tap(page.getByRole("link", { name: "Admin", exact: true }));
        await rec.tap(page.getByRole("tab", { name: "Sign-ins and alerts" }));
        await page.waitForTimeout(1500);
      },
    );
    await rec.say(
      "The Who did what tab shows changes to the records themselves, such as items and jobs.",
      async () => {
        await rec.tap(page.getByRole("tab", { name: "Who did what" }));
        await page.waitForTimeout(1500);
      },
    );
    await rec.say(
      "And Team use shows how much the team as a whole has been using StockControl.",
      async () => {
        await rec.tap(page.getByRole("tab", { name: "Team use" }));
        await page.waitForTimeout(1500);
      },
    );
    await rec.say("Finally, Costs, the last tab under Admin.", async () => {
      await rec.tap(page.getByRole("tab", { name: "Costs" }));
      await page.waitForURL(/\/billing/);
    });
    await rec.say(
      "This shows what hosting and the AI service have cost this month, and where the month is likely to end up. These are estimates. Your hosting and AI provider's own pages are the final word.",
      async () => {
        await page.waitForTimeout(3000);
        await rec.scroll(400);
      },
    );
    await rec.say("Opening this page does not use the AI service.", async () => {
      await rec.scroll(-400);
    });
  },
});

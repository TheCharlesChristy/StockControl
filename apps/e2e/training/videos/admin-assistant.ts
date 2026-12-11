import { expect } from "@playwright/test";

import { defineVideo } from "../runner.js";

export const adminAssistant = defineVideo({
  id: "admin-assistant",
  title: "Ask the Assistant about your stock",
  role: "Admin",
  roleKey: "admin",
  viewport: "desktop",
  summary: "Ask a question in plain English and get an answer from your own stock figures.",
  requiresAi: true,
  startPath: "/dashboard",
  run: async (rec) => {
    const { page } = rec;
    const box = page.getByRole("textbox", { name: "Message to the assistant" });

    await rec.say(
      "The Assistant answers questions about your stock in plain English. This video shows what it can do, and what to be careful of.",
    );
    await rec.say(
      "Press the sparkle button at the top of the screen to ask the Assistant.",
      async () => {
        await rec.tap(page.getByRole("link", { name: "Ask the Assistant" }));
        await page.waitForURL(/\/assistant/);
      },
    );
    await rec.say(
      "Ask it anything you would otherwise have to look up yourself. For example, what is running low on stock.",
      async () => {
        await rec.type(box, "What is running low on stock?");
      },
    );
    await rec.say("Press Send to put your question to the paid AI service.", async () => {
      await rec.tap(page.getByRole("button", { name: "Send", exact: true }));
    });
    await rec.say(
      "It looks in StockControl, and tells you what it finds. This usually takes a few seconds.",
      async () => {
        await expect(page.getByRole("log").or(page.getByLabel("Conversation"))).toContainText(
          /low|stock|nothing|sorry/i,
          {
            timeout: 120_000,
          },
        );
      },
    );
    await rec.say(
      "Read the answer. Above it, the words Looked at show what it checked. Press them to see each lookup. If a figure matters, press through to the item and check it for yourself.",
      async () => {
        const lookups = page.getByRole("button", { name: /^Looked at/ });
        /* An answer that needed no lookup has nothing folded above it. */
        if (await lookups.first().isVisible()) await rec.tap(lookups.first());
        await rec.scroll(300);
      },
    );
    await rec.say(
      "The Assistant can also suggest changes, such as creating a request. It never makes a change on its own. It shows you what it intends to do, and nothing happens until you press Confirm.",
      async () => {
        await page.waitForTimeout(400);
      },
    );
  },
});

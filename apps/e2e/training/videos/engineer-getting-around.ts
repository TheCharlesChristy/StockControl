import { expect } from "@playwright/test";

import { account } from "../config.js";
import { defineVideo } from "../runner.js";

export const engineerGettingAround = defineVideo({
  id: "engineer-getting-around",
  title: "Signing in and finding your way around",
  role: "Engineer",
  roleKey: "engineer",
  viewport: "phone",
  summary: "Sign in on a phone, then tour the stock list, the menu, your jobs and the help button.",
  startsSignedOut: true,
  startPath: "/sign-in",
  run: async (rec) => {
    const { page } = rec;
    const who = account("engineer");

    await rec.say(
      "Welcome to StockControl. In this video you will sign in, and see where everything is. It takes about two minutes.",
    );
    await rec.say("Type the username your office gave you.", async () => {
      await rec.type(page.getByLabel("Username"), who.username);
    });
    await rec.say(
      "Then your password. The dots are there so nobody looking over your shoulder can read it.",
      async () => {
        await rec.type(page.getByLabel("Password", { exact: true }), who.password);
      },
    );
    await rec.say("Press Sign in.", async () => {
      await rec.tap(page.getByRole("button", { name: "Sign in" }));
      await page.waitForURL((url) => !url.pathname.includes("sign-in"));
    });
    await rec.say(
      "This is the Overview. For an engineer it is the stock list: every part, and how many are ready to use.",
      async () => {
        await expect(page.getByRole("heading", { name: /Good to see you/ })).toBeVisible();
        await rec.scroll(380);
      },
    );
    await rec.say(
      "Ready to use means what is in the stores, minus what is already promised to jobs.",
      async () => {
        await rec.scroll(-380);
        await rec.spotlight(page.getByText(/Ready to use means/), 2600);
      },
    );
    await rec.say(
      "To find a part, type in the search box. You can search by name, by code, or by part number.",
      async () => {
        await rec.type(page.getByLabel("Search inventory"), "cable");
        await page.waitForTimeout(1200);
      },
    );
    await rec.say("Press the cross, or clear the box, to see everything again.", async () => {
      await page.getByLabel("Search inventory").fill("");
    });
    await rec.say("The menu is the three lines at the top left.", async () => {
      await rec.tap(page.getByRole("button", { name: "Open navigation" }));
    });
    await rec.say(
      "You can see your jobs, the activity log, the map of where things are kept, your van, and your stock counts.",
      async () => {
        await page.waitForTimeout(600);
      },
    );
    await rec.say("Let us look at your jobs.", async () => {
      await rec.tap(page.getByRole("dialog").getByRole("link", { name: "Jobs", exact: true }));
      await page.waitForURL(/\/jobs$/);
    });
    await rec.say("These are the jobs you are on. Press one to open it.", async () => {
      await rec.tap(page.getByRole("main").getByRole("link", { name: /^J-/ }).first());
      await page.waitForURL(/\/jobs\/[0-9a-f-]+$/);
    });
    await rec.say(
      "Here you can see who is on the job, the stock that has been set aside for it, and everything already at the site.",
      async () => {
        await rec.scroll(520);
        await rec.scroll(520);
        await rec.scroll(-1100);
      },
    );
    await rec.say(
      "If you are ever stuck, the question mark at the top gives you a short guide to the page you are on.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "How to use this page" }));
        await page.waitForTimeout(600);
      },
    );
    await rec.say("Close it when you are done.", async () => {
      await rec.tap(page.getByRole("button", { name: "Close page help" }));
    });
    await rec.say(
      "When you have finished for the day, open the menu and press Sign out.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "Open navigation" }));
        await rec.tap(page.getByRole("button", { name: "Sign out" }));
        await page.waitForURL(/sign-in/);
      },
    );
  },
});

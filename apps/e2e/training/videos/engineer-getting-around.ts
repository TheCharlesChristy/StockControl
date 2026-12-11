import { expect } from "@playwright/test";

import { account } from "../config.js";
import { defineVideo } from "../runner.js";

export const engineerGettingAround = defineVideo({
  id: "engineer-getting-around",
  title: "Signing in and finding your way around",
  role: "Engineer",
  roleKey: "engineer",
  viewport: "phone",
  summary:
    "Sign in on a phone, then tour Home, the bottom bar, stock search, your jobs and the help guide.",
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
      "This is Home. It has a search box for finding a part, and the jobs you are on, with what has been set aside for you on each one.",
      async () => {
        await expect(page.getByRole("heading", { name: /Good to see you/ })).toBeVisible();
        await rec.scroll(380);
        await rec.scroll(-380);
      },
    );
    await rec.say("To look up a part, press Stock at the bottom of the screen.", async () => {
      await rec.tap(
        page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Stock" }),
      );
      await page.waitForURL(/\/stock$/);
    });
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
    await rec.say(
      "The bar along the bottom is how you get around: Home, Jobs, Stock, and My van. The round button in the middle scans an item.",
      async () => {
        await rec.spotlight(page.getByRole("navigation", { name: "Main" }), 3200);
      },
    );
    await rec.say(
      "Stock also has the map of where things are kept. My van has your van and your stock counts. Your own activity log is in the menu behind the circle with your initials.",
      async () => {
        await page.waitForTimeout(600);
      },
    );
    await rec.say("Let us look at your jobs.", async () => {
      await rec.tap(
        page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Jobs" }),
      );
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
      "If you are ever stuck, open the menu behind the circle with your initials and press How to use this page. It gives you a short guide to the page you are on.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "Your account" }));
        await rec.tap(page.getByRole("menuitem", { name: "How to use this page" }));
        await page.waitForTimeout(600);
      },
    );
    await rec.say("Close it when you are done.", async () => {
      await rec.tap(page.getByRole("button", { name: "Close page help" }));
    });
    await rec.say(
      "When you have finished for the day, open the same menu and press Sign out.",
      async () => {
        await rec.tap(page.getByRole("button", { name: "Your account" }));
        await rec.tap(page.getByRole("menuitem", { name: "Sign out" }));
        await page.waitForURL(/sign-in/);
      },
    );
  },
});

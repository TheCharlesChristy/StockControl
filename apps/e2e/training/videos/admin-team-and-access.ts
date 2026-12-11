import { defineVideo, type Scene } from "../runner.js";
import { displayNameOf } from "../scenes.js";

interface TeamScene extends Scene {
  readonly officeName: string;
  readonly engineerName: string;
}

export const adminTeamAndAccess = defineVideo<TeamScene>({
  id: "admin-team-and-access",
  title: "Manage your team and what each person can do",
  role: "Admin",
  roleKey: "admin",
  viewport: "desktop",
  summary:
    "The three roles, adding a person, changing a role, and what happens when someone leaves.",
  startPath: "/dashboard",
  /* The people in the list depend on whose data this is, so the names are read, not assumed. */
  setup: async (as) => ({
    officeName: await displayNameOf(await as("office")),
    engineerName: await displayNameOf(await as("engineer")),
  }),
  run: async (rec, { officeName, engineerName }) => {
    const { page } = rec;

    await rec.say(
      "This video is for the person who looks after StockControl. It shows how to add people, what each role can do, and how to switch somebody off when they leave.",
    );
    await rec.say(
      "Open Admin from the menu. Only Admins can see this section, and Team is its first tab.",
      async () => {
        await rec.tap(page.getByRole("link", { name: "Admin", exact: true }));
        await page.waitForURL(/\/team$/);
      },
    );
    await rec.say(
      "There are three roles, and they are fixed. An Engineer can look at stock, take it out for a job, put it back, and ask for more. Office can do all of that, and also manage stock, orders and requests. Admin can also manage people and see the costs.",
      async () => {
        await rec.spotlight(page.getByRole("table", { name: "Users" }), 3000);
      },
    );
    await rec.say(
      "Each role is checked by the system on every request. Hiding a button is not what keeps anybody out.",
      async () => {
        await page.waitForTimeout(300);
      },
    );
    await rec.say("To add somebody, press New user.", async () => {
      await rec.tap(page.getByRole("button", { name: "New user" }));
    });
    await rec.say(
      "Choose a username. This is what they sign in with. Add their name, and an email if they have one.",
      async () => {
        const dialog = page.getByRole("dialog");
        await rec.type(
          dialog.getByRole("textbox", { name: "Username", exact: true }),
          "new.engineer",
        );
        await rec.type(dialog.getByRole("textbox", { name: "Name", exact: true }), "New Engineer");
      },
    );
    await rec.say(
      "Choose their role, and give them a first password. Tell them it in person, or by phone, and they will be asked to choose their own the first time they sign in.",
      async () => {
        await rec.tap(page.getByRole("dialog").getByRole("combobox", { name: /Role/ }));
        await page.waitForTimeout(1200);
        await page.keyboard.press("Escape");
      },
    );
    await rec.say("We will not create anybody now, so press Cancel.", async () => {
      await rec.tap(page.getByRole("dialog").getByRole("button", { name: "Cancel" }));
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    });
    await rec.say(
      "To change somebody's role, use the box in their row. You cannot change your own role, or switch yourself off, so nobody can lock the company out by accident.",
      async () => {
        await rec.spotlight(
          page.getByRole("row", { name: new RegExp(officeName) }).getByRole("combobox"),
          3000,
        );
      },
    );
    await rec.say(
      "The tick in the Active column switches a person on or off. Switching somebody off signs them out straight away. Their history is kept, so the records still say who did what.",
      async () => {
        await rec.spotlight(
          page.getByRole("checkbox", { name: new RegExp(`Active: ${officeName}`) }),
          3200,
        );
      },
    );
    await rec.say("Press a name to open that person's page.", async () => {
      await rec.tap(page.getByRole("link", { name: engineerName, exact: true }));
      await page.waitForURL(/\/team\/[0-9a-f-]+$/);
    });
    await rec.say(
      "Here you can change their details, and see how much they have done, such as stock movements and requests. You can also download everything the system holds about them, which you will need if they ask to see it.",
      async () => {
        await rec.scroll(500);
        await rec.scroll(-500);
      },
    );
  },
});

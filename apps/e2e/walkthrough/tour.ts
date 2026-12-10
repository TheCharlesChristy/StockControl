import fs from "node:fs";
import path from "node:path";

import type { Browser, BrowserContext, Locator, Page, TestInfo } from "@playwright/test";

/*
 * The plumbing for the walkthrough: one recorded browser per role, a caption
 * burned into the video for every step, and a step runner that carries on after
 * a failure. A walkthrough that stops at the first renamed button would hide
 * everything after it, and the point of watching it is to see all of the app.
 */

export interface Account {
  readonly username: string;
  readonly password: string;
}

/** Sign-in did not work, so nothing after it can: the tour stops at once. */
export class SignInError extends Error {}

/** Too many steps in a row failed: the rest of this role would only time out. */
export class TourAbort extends Error {}

const MAX_FAILURES_IN_A_ROW = 5;

export interface StepResult {
  readonly title: string;
  readonly ok: boolean;
  readonly seconds: number;
  readonly error?: string;
}

export const settings = {
  baseUrl: (process.env.WALKTHROUGH_URL ?? "http://localhost:5173").replace(/\/+$/, ""),
  password: process.env.WALKTHROUGH_PASSWORD ?? "demo-password",
  admin: process.env.WALKTHROUGH_ADMIN ?? "admin.owner",
  office: process.env.WALKTHROUGH_OFFICE ?? "office.desk",
  engineer: process.env.WALKTHROUGH_ENGINEER ?? "engineer.one",
  /** Paid AI steps (the Assistant, "Read this invoice") run unless this is "0". */
  ai: process.env.WALKTHROUGH_AI !== "0",
  /** Multiplies every pause. 0.5 is twice as fast, 2 is twice as slow. */
  pace: Number(process.env.WALKTHROUGH_PACE ?? "1"),
  outputDir: path.resolve(
    import.meta.dirname,
    "..",
    process.env.WALKTHROUGH_OUTPUT ?? "walkthrough-output",
  ),
  /** Stamps the records the run creates so they are easy to find and delete. */
  stamp: new Date().toISOString().slice(5, 16).replace("T", " "),
};

/** A role whose username is "skip" is left out of the run. */
export function skipped(role: "admin" | "office" | "engineer"): boolean {
  return settings[role].trim().toLowerCase() === "skip";
}

export function account(role: "admin" | "office" | "engineer"): Account {
  return { username: settings[role], password: settings.password };
}

const CAPTION_SCRIPT = `
(() => {
  const KEY = "walkthrough-caption";
  const draw = () => {
    const text = sessionStorage.getItem(KEY) || "";
    let bar = document.getElementById("walkthrough-caption");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "walkthrough-caption";
      bar.style.cssText = "position:fixed;left:50%;top:6px;transform:translateX(-50%);max-width:94vw;z-index:2147483647;pointer-events:none;background:rgba(15,23,42,.88);color:#fff;font:600 14px/1.3 system-ui,sans-serif;padding:7px 14px;border-radius:999px;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.3)";
      document.documentElement.appendChild(bar);
    }
    bar.textContent = text;
    bar.style.display = text ? "block" : "none";
  };
  window.addEventListener("walkthrough-caption", draw);
  document.addEventListener("DOMContentLoaded", draw);

  const dot = () => {
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:3px solid #f97316;background:rgba(249,115,22,.25);z-index:2147483646;pointer-events:none;transition:transform .12s";
    document.documentElement.appendChild(d);
    return d;
  };
  let cursor;
  const move = (e) => {
    cursor = cursor || dot();
    cursor.style.left = e.clientX + "px";
    cursor.style.top = e.clientY + "px";
  };
  const press = () => { if (cursor) { cursor.style.transform = "scale(1.8)"; setTimeout(() => { cursor.style.transform = ""; }, 200); } };
  document.addEventListener("mousemove", move, true);
  document.addEventListener("pointerdown", (e) => { move(e); press(); }, true);
})();
`;

export class Tour {
  readonly results: StepResult[] = [];
  private shots = 0;
  private failuresInARow = 0;

  private constructor(
    readonly page: Page,
    private readonly context: BrowserContext,
    private readonly viewport: string,
    readonly role: string,
    private readonly folder: string,
  ) {}

  /** Opens a recording browser. `viewport` is "desktop" or "mobile". */
  static async open(browser: Browser, testInfo: TestInfo, role: string): Promise<Tour> {
    const viewport = testInfo.project.name;
    const folder = path.join(settings.outputDir, viewport);
    /* So a re-run of one role never leaves the last run's screenshots behind. */
    fs.rmSync(path.join(folder, "screens", role), { recursive: true, force: true });
    fs.mkdirSync(path.join(folder, "screens", role), { recursive: true });

    const size = viewport === "mobile" ? { width: 390, height: 844 } : { width: 1440, height: 900 };
    const context = await browser.newContext({
      baseURL: settings.baseUrl,
      viewport: size,
      recordVideo: { dir: path.join(folder, ".raw"), size },
      ...(viewport === "mobile"
        ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
        : { deviceScaleFactor: 1 }),
      acceptDownloads: true,
    });
    await context.addInitScript(CAPTION_SCRIPT);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    return new Tour(page, context, viewport, role, folder);
  }

  /** "desktop" or "mobile", used to keep the two runs' records apart. */
  get size(): string {
    return this.viewport;
  }

  get phone(): boolean {
    return this.viewport === "mobile";
  }

  async pause(ms = 1200): Promise<void> {
    await this.page.waitForTimeout(Math.round(ms * settings.pace));
  }

  async caption(text: string): Promise<void> {
    await this.page
      .evaluate((value) => {
        sessionStorage.setItem("walkthrough-caption", value);
        window.dispatchEvent(new Event("walkthrough-caption"));
      }, text)
      .catch(() => undefined);
  }

  /**
   * One captioned step. A failure is recorded with a screenshot and the tour
   * moves on, because the next step is usually independent of it.
   */
  async step(title: string, work: () => Promise<void>): Promise<boolean> {
    const started = Date.now();
    await this.caption(`${this.role}: ${title}`);
    try {
      await work();
      await this.pause();
      await this.shot(title);
      this.failuresInARow = 0;
      this.results.push({ title, ok: true, seconds: (Date.now() - started) / 1000 });
      return true;
    } catch (error: unknown) {
      if (error instanceof SignInError) {
        await this.shot("sign-in problem");
        this.results.push({ title, ok: false, seconds: 0, error: error.message });
        throw error;
      }
      const message = (error instanceof Error ? error.message : String(error))
        .split("\n")
        .slice(0, 3)
        .join(" ")
        .slice(0, 300);
      await this.caption(`PROBLEM: ${title}`);
      await this.page.keyboard.press("Escape").catch(() => undefined);
      await this.shot(`FAILED ${title}`);
      this.results.push({
        title,
        ok: false,
        seconds: (Date.now() - started) / 1000,
        error: message,
      });
      this.failuresInARow += 1;
      if (this.failuresInARow >= MAX_FAILURES_IN_A_ROW) {
        throw new TourAbort(
          `Stopped: ${String(MAX_FAILURES_IN_A_ROW)} steps in a row failed, so the rest would only time out. Look at the last screenshot in the ${this.role} folder.`,
        );
      }
      return false;
    }
  }

  async shot(label: string): Promise<void> {
    this.shots += 1;
    const safe = label
      .replace(/[^a-z0-9]+/gi, "-")
      .toLowerCase()
      .slice(0, 60);
    await this.page
      .screenshot({
        path: path.join(
          this.folder,
          "screens",
          this.role,
          `${String(this.shots).padStart(2, "0")}-${safe}.png`,
        ),
      })
      .catch(() => undefined);
  }

  async signIn(who: Account): Promise<void> {
    const { page } = this;
    try {
      await page.goto("/sign-in");
      await page.getByLabel("Username").fill(who.username);
    } catch {
      throw new SignInError(
        `Could not open the sign-in page at ${settings.baseUrl}/sign-in. Check WALKTHROUGH_URL: it must be the web address you open in a browser.`,
      );
    }
    await page.getByLabel("Password", { exact: true }).fill(who.password);
    await this.pause(600);
    await page.getByRole("button", { name: "Sign in" }).click();

    const outcome = await Promise.race([
      page
        .waitForURL((url) => !url.pathname.includes("sign-in"), { timeout: 20_000 })
        .then(() => "in" as const),
      page
        .getByRole("alert")
        .first()
        .waitFor({ timeout: 20_000 })
        .then(() => "refused" as const),
    ]).catch(() => "silent" as const);

    if (outcome !== "in") {
      const shown =
        outcome === "refused"
          ? (
              await page
                .getByRole("alert")
                .first()
                .innerText()
                .catch(() => "")
            ).trim() || "(no text)"
          : "nothing at all";
      throw new SignInError(
        `Signing in as "${who.username}" at ${settings.baseUrl} did not work: the page showed ${shown}. ` +
          `Check that this user exists there and that WALKTHROUGH_PASSWORD is right ` +
          `(set WALKTHROUGH_ADMIN / WALKTHROUGH_OFFICE / WALKTHROUGH_ENGINEER to a real username, ` +
          `or "skip" to leave that role out). If the page says the request was refused, WALKTHROUGH_URL ` +
          `is not the web address the API trusts.`,
      );
    }
  }

  /** Opens a page and waits for its first load to finish. */
  async go(target: string): Promise<void> {
    await this.page.goto(target);
    await this.page.waitForLoadState("load");
    await this.page
      .locator('[aria-busy="true"], [role="progressbar"]')
      .first()
      .waitFor({ state: "detached", timeout: 10_000 })
      .catch(() => undefined);
  }

  /** Scrolls down and back so the viewer sees the whole page. */
  async scrollThrough(): Promise<void> {
    const steps = this.phone ? 3 : 2;
    await this.page.mouse.move(this.phone ? 195 : 800, 450);
    for (let index = 0; index < steps; index += 1) {
      await this.page.mouse.wheel(0, this.phone ? 500 : 450);
      await this.pause(500);
    }
    await this.page.mouse.wheel(0, -10_000);
    await this.pause(400);
  }

  /** Opens the navigation drawer on a phone; a no-op on a desktop. */
  async openMenu(): Promise<void> {
    if (!this.phone) {
      return;
    }
    await this.page.getByRole("button", { name: /menu/i }).first().click();
    await this.pause(700);
  }

  async clickFirstIn(scope: Locator, name?: string | RegExp): Promise<void> {
    const link = scope.getByRole("link", name === undefined ? {} : { name }).first();
    await link.click();
  }

  /** Closes the browser, saves the video and writes this role's step list. */
  async finish(): Promise<StepResult[]> {
    await this.caption("");
    const video = this.page.video();
    await this.context.close();
    if (video !== null) {
      await video.saveAs(path.join(this.folder, `${this.role}.webm`));
      await video.delete().catch(() => undefined);
    }
    fs.rmSync(path.join(this.folder, ".raw"), { recursive: true, force: true });

    const lines = this.results.map(
      (result) =>
        `- ${result.ok ? "OK    " : "FAILED"} ${result.title} (${result.seconds.toFixed(1)}s)${
          result.error === undefined ? "" : `\n    ${result.error}`
        }`,
    );
    fs.writeFileSync(
      path.join(this.folder, `${this.role}-steps.md`),
      `# ${this.viewport} / ${this.role}\n\n${lines.join("\n")}\n`,
    );
    return this.results;
  }
}

/**
 * Desktop and phone run side by side, and a store can only be counted once at
 * a time, so the stock count section takes turns through a lock folder.
 */
export async function withLock<T>(name: string, work: () => Promise<T>): Promise<T> {
  const lock = path.join(settings.outputDir, `.lock-${name}`);
  fs.mkdirSync(settings.outputDir, { recursive: true });
  const deadline = Date.now() + 4 * 60_000;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch {
      if (Date.now() > deadline) {
        fs.rmSync(lock, { recursive: true, force: true });
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  try {
    return await work();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

import fs from "node:fs";
import path from "node:path";

import type { Page } from "@playwright/test";

import type { Visit } from "./pages.js";
import { settings, type Role } from "./settings.js";

/** What happened on one screen. `skipped` is never a pass: the report shows why. */
export interface ScreenResult {
  readonly role: Role;
  readonly viewport: string;
  readonly label: string;
  readonly path: string;
  readonly outcome: "pass" | "fail" | "skipped";
  readonly problems: readonly string[];
  readonly screenshot?: string;
  readonly seconds: number;
}

/** Titles of the pages the app shows when it breaks. Seeing one on any screen is a failure. */
const BROKEN_HEADINGS = [
  "StockControl could not start",
  "This page could not be displayed",
  "This view could not be loaded",
];

/*
 * Chrome logs "Failed to load resource" for every 4xx or 5xx. The response
 * listener already reports those with their address, so the console copy would
 * only say the same thing twice.
 */
const NOISE = /Failed to load resource/;

export class Watcher {
  private readonly api: string[] = [];
  private readonly console: string[] = [];
  private allowRefusal = false;

  constructor(page: Page) {
    page.on("response", (response) => {
      const url = new URL(response.url());
      if (!url.pathname.startsWith("/api/")) return;
      const status = response.status();
      /* A refused screen is meant to be refused: the API says 403 and the page says why. */
      if (status === 403 && this.allowRefusal) return;
      if (status >= 400) {
        this.api.push(`${String(status)} from ${response.request().method()} ${url.pathname}`);
      }
    });
    page.on("console", (message) => {
      if (message.type() === "error" && !NOISE.test(message.text())) {
        this.console.push(message.text().slice(0, 200));
      }
    });
    page.on("pageerror", (error) =>
      this.console.push(`Script error: ${error.message}`.slice(0, 200)),
    );
  }

  /** Forgets everything seen so far, so the next screen is judged on its own. */
  start(allowRefusal: boolean): void {
    this.api.length = 0;
    this.console.length = 0;
    this.allowRefusal = allowRefusal;
  }

  problems(): string[] {
    return [...new Set([...this.api, ...this.console])];
  }
}

export async function settle(page: Page, extra?: () => Promise<void>): Promise<string | undefined> {
  await page.waitForLoadState("load");
  const spinner = page.locator('[aria-busy="true"], [role="progressbar"]').first();
  const gone = await spinner
    .waitFor({ state: "detached", timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  /*
   * Every screen has a heading, and a client-side redirect (Office sent from a
   * log tab to the movements) leaves the page empty for a moment, so a picture
   * taken on "load" alone catches a blank page.
   */
  const drawn = await page
    .locator("h1:visible")
    .first()
    .waitFor({ timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  if (extra !== undefined) await extra().catch(() => undefined);
  /* Charts and the map paint a moment after their data arrives. */
  await page.waitForTimeout(500);
  if (!gone) return "Still showing a loading spinner after 20 seconds";
  return drawn ? undefined : "The page stayed empty: no heading appeared within 15 seconds";
}

/** The map needs a list of maps and then the map, so it is later than the rest. */
async function locationsReady(page: Page): Promise<void> {
  await page
    .getByRole("region", { name: "Location map" })
    .or(page.getByText("No map yet"))
    .waitFor({ timeout: 30_000 });
}

const slug = (text: string): string =>
  text
    .replace(/[^a-z0-9]+/gi, "-")
    .toLowerCase()
    .replace(/^-|-$/g, "")
    .slice(0, 60);

export class Sweeper {
  readonly results: ScreenResult[] = [];
  private count = 0;
  private readonly watcher: Watcher;

  constructor(
    private readonly page: Page,
    private readonly role: Role,
    private readonly viewport: string,
    /** The picture folder, when one role makes two sets of pictures. */
    private readonly folderName: string = role,
  ) {
    this.watcher = new Watcher(page);
  }

  private folder(): string {
    return path.join(settings.outputDir, this.viewport, this.folderName);
  }

  async shot(label: string): Promise<string> {
    this.count += 1;
    const file = path.join(
      this.viewport,
      this.folderName,
      `${String(this.count).padStart(2, "0")}-${slug(label)}.png`,
    );
    fs.mkdirSync(this.folder(), { recursive: true });
    await this.page
      .screenshot({ path: path.join(settings.outputDir, file), fullPage: true })
      .catch(() => undefined);
    return file;
  }

  /** Opens one address, checks the screen and takes its picture. */
  async visit(visit: Visit): Promise<void> {
    const { page } = this;
    const started = Date.now();
    const problems: string[] = [];
    this.watcher.start(visit.refused === true);

    try {
      await page.goto(visit.path);
      const stuck = await settle(
        page,
        visit.path === "/locations" ? () => locationsReady(page) : undefined,
      );
      if (stuck !== undefined) problems.push(stuck);

      const heading = await this.firstHeading();
      for (const broken of BROKEN_HEADINGS) {
        if (heading === broken) problems.push(`The app showed its error page: "${broken}"`);
      }

      if (visit.redirectsTo !== undefined) {
        const landed = new URL(page.url()).pathname;
        if (landed !== visit.redirectsTo) {
          problems.push(`Expected to be sent to ${visit.redirectsTo} but ended up on ${landed}`);
        }
      }
      if (visit.refused === true) {
        if (heading !== "Access restricted") {
          problems.push(`Expected "Access restricted" but the page showed "${heading}"`);
        }
      } else if (heading === "Access restricted" && visit.mayBeSwitchedOff !== true) {
        problems.push(`This role was refused here, but should be allowed ("Access restricted")`);
      }

      if (visit.title !== undefined && visit.refused !== true) {
        const title = await page.title();
        if (title !== `${visit.title} · StockControl`) {
          problems.push(`Page title is "${title}", expected "${visit.title} · StockControl"`);
        }
      }
      if (
        visit.heading !== undefined &&
        visit.refused !== true &&
        heading !== "Access restricted"
      ) {
        const wanted = visit.heading;
        const seen = await page
          .getByRole("heading", { name: wanted })
          .first()
          .isVisible()
          .catch(() => false);
        if (!seen) problems.push(`No heading "${String(wanted)}" on the page`);
      }

      /* The mobile audit's most common finding: a page wider than the phone. */
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      if (overflow > 1) {
        problems.push(`Wider than the screen by ${String(overflow)} px (needs sideways scrolling)`);
      }

      problems.push(...this.watcher.problems());
    } catch (error: unknown) {
      problems.push(
        `Could not open the page: ${(error instanceof Error ? error.message : String(error)).split("\n")[0] ?? ""}`,
      );
    }

    const screenshot = await this.shot(visit.label);
    this.results.push({
      role: this.role,
      viewport: this.viewport,
      label: visit.label,
      path: visit.path,
      outcome: problems.length === 0 ? "pass" : "fail",
      problems,
      screenshot,
      seconds: (Date.now() - started) / 1000,
    });

    if (visit.open !== undefined && problems.length === 0) {
      await this.openRecords(visit, visit.open);
    }
  }

  /** Follows links from a list screen to the records it lists. */
  private async openRecords(parent: Visit, open: NonNullable<Visit["open"]>): Promise<void> {
    const { page } = this;
    const hrefs = await page
      .locator("main a[href]")
      .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
    const wanted = [...new Set(hrefs.filter((href) => open.link.test(href)))].slice(
      0,
      open.all ?? 1,
    );

    if (wanted.length === 0) {
      this.results.push({
        role: this.role,
        viewport: this.viewport,
        label: open.label,
        path: parent.path,
        outcome: "skipped",
        problems: [`Nothing to open: ${parent.label} listed no records for this user`],
        seconds: 0,
      });
      return;
    }
    for (const [index, href] of wanted.entries()) {
      await this.visit({
        label: wanted.length > 1 ? `${open.label} ${String(index + 1)}` : open.label,
        path: href,
      });
    }
  }

  /**
   * A checked moment that is not a page load, such as "the phone lost signal".
   * The work throws a plain sentence to fail; a picture is taken either way.
   */
  async step(label: string, path: string, work: () => Promise<void>): Promise<boolean> {
    const started = Date.now();
    const problems: string[] = [];
    try {
      await work();
    } catch (error: unknown) {
      problems.push((error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "");
    }
    this.results.push({
      role: this.role,
      viewport: this.viewport,
      label,
      path,
      outcome: problems.length === 0 ? "pass" : "fail",
      problems,
      screenshot: await this.shot(label),
      seconds: (Date.now() - started) / 1000,
    });
    return problems.length === 0;
  }

  skip(label: string, path: string, reason: string): void {
    this.results.push({
      role: this.role,
      viewport: this.viewport,
      label,
      path,
      outcome: "skipped",
      problems: [reason],
      seconds: 0,
    });
  }

  private async firstHeading(): Promise<string> {
    const headings = this.page.locator("h1:visible");
    const count = await headings.count();
    return count === 0 ? "" : ((await headings.first().innerText()).trim().split("\n")[0] ?? "");
  }
}

/** Keeps each test's results where the report step can find them. */
export function saveResults(name: string, results: readonly ScreenResult[]): void {
  const folder = path.join(settings.outputDir, ".results");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `${name}.json`), JSON.stringify(results, null, 1));
}

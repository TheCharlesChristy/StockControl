import type { Browser, BrowserContext, Page } from "@playwright/test";

import { account, settings, type Role } from "./config.js";

/*
 * Sets the scene off camera. A training video has to start from a known
 * position (a job with stock already on it, a request waiting to be answered),
 * and getting there on camera would double its length and bore the viewer. So
 * this signs in without recording and calls the same API the app does.
 */

export interface ApiResult<T> {
  readonly status: number;
  readonly body: T;
}

export class Prep {
  private constructor(
    private readonly context: BrowserContext,
    readonly page: Page,
  ) {}

  static async signIn(browser: Browser, role: Role): Promise<Prep> {
    const context = await browser.newContext({ baseURL: settings.baseUrl, locale: "en-GB" });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    const who = account(role);
    await page.goto("/sign-in");
    await page.getByLabel("Username").fill(who.username);
    await page.getByLabel("Password", { exact: true }).fill(who.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL((url) => !url.pathname.includes("sign-in"));
    return new Prep(context, page);
  }

  /** The sign-in this made, so a recording can start already signed in. */
  storageState(): ReturnType<BrowserContext["storageState"]> {
    return this.context.storageState();
  }

  async api<T>(method: "GET" | "POST" | "PUT" | "PATCH", path: string, body?: unknown): Promise<T> {
    const result = await this.page.evaluate(
      async ({ verb, url, payload }) => {
        const response = await fetch(`/api/v1${url}`, {
          method: verb,
          credentials: "include",
          headers: {
            Accept: "application/json",
            ...(payload === undefined ? {} : { "Content-Type": "application/json" }),
          },
          ...(payload === undefined ? {} : { body: payload }),
        });
        return { status: response.status, text: await response.text() };
      },
      { verb: method, url: path, payload: body === undefined ? undefined : JSON.stringify(body) },
    );
    if (result.status >= 400) {
      /* The API's own words say what it refused, e.g. a quantity above what is held. */
      const reason = /"detail":"([^"]*)"/u.exec(result.text)?.[1] ?? "";
      throw new Error(
        `Setting the scene failed: ${method} ${path} answered ${String(result.status)}. ${reason}`,
      );
    }
    return (result.text === "" ? {} : JSON.parse(result.text)) as T;
  }

  async close(): Promise<void> {
    await this.context.close();
  }
}

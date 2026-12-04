import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const SOURCE_ROOT = path.resolve(import.meta.dirname, "..");

const sourceFiles = (directory: string): string[] =>
  readdirSync(directory).flatMap((entry) => {
    const full = path.join(directory, entry);

    if (statSync(full).isDirectory()) {
      return sourceFiles(full);
    }

    return /\.(ts|tsx)$/u.test(entry) && !/\.test\.tsx?$/u.test(entry) && !full.includes("/test/")
      ? [full]
      : [];
  });

const STORAGE_APIS = /\b(localStorage|sessionStorage|indexedDB|document\.cookie|serviceWorker)\b/u;

/*
 * PECR regulation 6 and the ePrivacy Directive cover any storage on a person's
 * device, not only cookies, and the cookie policy promises there is exactly
 * what it lists. A feature that quietly reaches for localStorage would make
 * that page untrue and might need consent before it ships, so it fails here
 * until somebody has decided which of those it is and updated the page.
 */
describe("what the web client stores in a browser", () => {
  it("is only what the cookie policy lists", () => {
    const users = sourceFiles(SOURCE_ROOT)
      .filter((file) => STORAGE_APIS.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(SOURCE_ROOT, file));

    expect(users).toEqual(["features/stock-capture/capture-storage.ts"]);
  });

  it("names every storage key in the cookie policy", () => {
    const storage = readFileSync(
      path.join(SOURCE_ROOT, "features/stock-capture/capture-storage.ts"),
      "utf8",
    );
    const key = /STORAGE_KEY = "([^"]+)"/u.exec(storage)?.[1];
    const policy = readFileSync(path.join(SOURCE_ROOT, "pages/CookiePolicyPage.tsx"), "utf8");

    expect(key).toBeDefined();
    expect(policy).toContain(key);
  });
});

/*
 * "The browser reaches no third party" is a promise in CLAUDE.md, the privacy
 * notice and the cookie policy, and the Content Security Policy enforces it at
 * runtime. This is the cheaper check that catches a hard-coded address in
 * review rather than in a blocked request in production.
 */
describe("what the web client links to", () => {
  it("contains no web address other than the regulator's complaint page", () => {
    const addresses = sourceFiles(SOURCE_ROOT).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/https?:\/\/[^\s"'`)]+/gu)]
        .map((match) => match[0])
        .filter((address) => !address.startsWith("http://www.w3.org/")),
    );

    expect(new Set(addresses)).toEqual(new Set(["https://ico.org.uk/make-a-complaint/"]));
  });
});

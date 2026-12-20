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
/**
 * What a module that is allowed to use browser storage does with it that the
 * cookie policy does not account for: a call on a key other than the one
 * constant the policy names, a second key literal, or a call that touches
 * keys it does not name (`clear`, `key`).
 */
const storageViolations = (source: string): string[] => {
  const violations: string[] = [];

  for (const match of source.matchAll(/\.(?:get|set|remove)Item\(\s*([^,)\s]+)/gu)) {
    if (match[1] !== "STORAGE_KEY") {
      violations.push(`uses the key ${match[1] ?? "?"} rather than STORAGE_KEY`);
    }
  }
  if (/\b(?:localStorage|sessionStorage)\.(?:clear|key)\(|storage\.(?:clear|key)\(/u.test(source)) {
    violations.push("reaches keys it does not name");
  }
  const keyLiterals = [...source.matchAll(/"(stockcontrol\.[^"]+)"/gu)];
  if (keyLiterals.length !== 1) {
    violations.push(`declares ${String(keyLiterals.length)} key literals, expected exactly one`);
  }

  return violations;
};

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

    expect(users).toEqual([
      "features/stock-capture/capture-storage.ts",
      "offline/shell.ts",
      "offline/storage.ts",
    ]);
  });

  /*
   * Offline mode keeps a database and a service worker on a phone, and only once
   * somebody has switched it on. The policy has to name the database, because a
   * name that has drifted from the page is a promise that has stopped being true.
   */
  it("names the offline database in the cookie policy, and opens no other", () => {
    const storage = readFileSync(path.join(SOURCE_ROOT, "offline/storage.ts"), "utf8");
    const database = /OFFLINE_DATABASE = "([^"]+)"/u.exec(storage)?.[1];
    const policy = readFileSync(path.join(SOURCE_ROOT, "pages/CookiePolicyPage.tsx"), "utf8");

    expect(database).toBeDefined();
    expect(policy).toContain(database);
    expect([...storage.matchAll(/indexedDB\.open\(/gu)]).toHaveLength(1);
  });

  it("uses one key in the module that is allowed to, and names it in the cookie policy", () => {
    const storage = readFileSync(
      path.join(SOURCE_ROOT, "features/stock-capture/capture-storage.ts"),
      "utf8",
    );
    const key = /STORAGE_KEY = "([^"]+)"/u.exec(storage)?.[1];
    const policy = readFileSync(path.join(SOURCE_ROOT, "pages/CookiePolicyPage.tsx"), "utf8");

    expect(storageViolations(storage)).toEqual([]);
    expect(key).toBeDefined();
    expect(policy).toContain(key);
  });

  /*
   * The first version of this guard only checked which files touched storage
   * and that the first key was documented, so a second key written from the
   * allowed module slipped past it. These cases pin the gap shut.
   */
  it("notices an undisclosed key written from the allowed module", () => {
    const allowed = 'const STORAGE_KEY = "stockcontrol.capture.progress";';

    expect(
      storageViolations(`${allowed}\nwindow.localStorage.setItem("stockcontrol.unlisted", "x");`),
    ).not.toEqual([]);
    expect(
      storageViolations(
        `${allowed}\nconst OTHER = "stockcontrol.unlisted";\nstorage.setItem(OTHER, "x");`,
      ),
    ).not.toEqual([]);
    expect(storageViolations(`${allowed}\nstorage.getItem(STORAGE_KEY);`)).toEqual([]);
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

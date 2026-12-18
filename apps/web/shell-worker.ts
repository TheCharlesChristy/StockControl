import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";

import type { Plugin } from "vite";

/*
 * The file the browser installs so StockControl can open with no signal. It
 * lives here, generated at build time, because the list of files it keeps is
 * the build's own: every route is loaded on demand, so a worker that kept only
 * the front page would leave every other screen blank offline.
 *
 * It keeps the program's files and nothing else. It never touches /api, so
 * what the app knows about stock lives in one place with its own rules, and
 * it stays out of /oauth, /mcp and the like.
 */

const publicFiles = (directory: string, prefix = ""): string[] =>
  readdirSync(directory).flatMap((entry) => {
    const full = path.join(directory, entry);

    return statSync(full).isDirectory()
      ? publicFiles(full, `${prefix}${entry}/`)
      : [`/${prefix}${entry}`];
  });

export function workerSource(assets: readonly string[], version: string): string {
  return `"use strict";
const CACHE = "stockcontrol-shell-${version}";
const ASSETS = ${JSON.stringify(assets)};
/*
 * Files are saved by asking for them plainly, but a script or a font is later
 * requested with an Origin header, and a server that answers "Vary: Origin" would
 * make every one of those a miss. The saved copy is the right one either way.
 */
const MATCH = { ignoreVary: true };
/* Past this, a page that is still loading is as good as offline. */
const NAVIGATION_PATIENCE_MS = 4000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("stockcontrol-shell-") && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

const handsOff = (pathname) =>
  pathname.startsWith("/api/") ||
  pathname.startsWith("/oauth/") ||
  pathname.startsWith("/.well-known/") ||
  pathname === "/mcp" ||
  pathname === "/health";

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== "GET" || url.origin !== self.location.origin || handsOff(url.pathname)) {
    return;
  }

  if (request.mode === "navigate") {
    const shell = () => caches.match("/index.html", MATCH);
    const patience = new Promise((resolve) => setTimeout(() => resolve(null), NAVIGATION_PATIENCE_MS));

    event.respondWith(
      Promise.race([fetch(request).catch(() => null), patience]).then((response) => response || shell()),
    );
    return;
  }

  event.respondWith(caches.match(request, MATCH).then((hit) => hit || fetch(request)));
});
`;
}

export function shellWorkerPlugin(): Plugin {
  let publicDirectory = "";

  return {
    name: "stockcontrol-shell-worker",
    apply: "build",
    configResolved(config): void {
      publicDirectory = config.publicDir;
    },
    generateBundle(_options, bundle): void {
      const built = Object.keys(bundle).map((name) => `/${name}`);
      const rest = [
        ...new Set([...built, ...(publicDirectory === "" ? [] : publicFiles(publicDirectory))]),
      ].filter((name) => name !== "/sw.js" && name !== "/index.html");
      /* The page itself is added by Vite after this runs, so it is named here rather than found. */
      const assets = ["/", "/index.html", ...rest];
      const version = createHash("sha256").update(assets.join("\n")).digest("hex").slice(0, 12);

      this.emitFile({ type: "asset", fileName: "sw.js", source: workerSource(assets, version) });
    },
  };
}

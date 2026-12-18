import { Script } from "node:vm";

import { describe, expect, it } from "vitest";

import { workerSource } from "./shell-worker";

describe("the worker that lets the app open with no signal", () => {
  const source = workerSource(["/", "/index.html", "/assets/app-abc123.js"], "v1");

  it("keeps every file it was told about", () => {
    expect(source).toContain('"/assets/app-abc123.js"');
    expect(source).toContain("stockcontrol-shell-v1");
  });

  /*
   * What a person does is held by the app with rules of its own. A worker that
   * answered /api itself could show a stale stock level as if it were live.
   */
  it("stays out of the API, sign-in handshakes and anything that is not a page or a file", () => {
    expect(source).toContain('pathname.startsWith("/api/")');
    expect(source).toContain('pathname.startsWith("/oauth/")');
    expect(source).toContain('request.method !== "GET"');
  });

  it("is valid JavaScript", () => {
    expect(() => new Script(source)).not.toThrow();
  });
});

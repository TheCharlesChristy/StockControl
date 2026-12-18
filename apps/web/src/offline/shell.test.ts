import { afterEach, describe, expect, it, vi } from "vitest";

import { serviceWorkerShell } from "./shell";

describe("installing and removing the worker that lets the app open with no signal", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("installs it for the whole app, and always asks the server for a newer one", async () => {
    const register = vi.fn(() => Promise.resolve({}));
    vi.stubGlobal("navigator", { serviceWorker: { register } });

    await serviceWorkerShell.enable();

    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/", updateViaCache: "none" });
  });

  it("does nothing on a browser that has no such thing", async () => {
    vi.stubGlobal("navigator", {});

    await expect(serviceWorkerShell.enable()).resolves.toBeUndefined();
    await expect(serviceWorkerShell.disable()).resolves.toBeUndefined();
  });

  /*
   * Switching offline mode off promises to remove everything it kept, so the
   * worker goes and so do its saved files, but nothing else's.
   */
  it("removes the worker and only its own saved files", async () => {
    const unregister = vi.fn(() => Promise.resolve(true));
    const remove = vi.fn(() => Promise.resolve(true));
    vi.stubGlobal("navigator", {
      serviceWorker: { getRegistrations: () => Promise.resolve([{ unregister }]) },
    });
    vi.stubGlobal("caches", {
      keys: () => Promise.resolve(["stockcontrol-shell-abc", "somebody-elses"]),
      delete: remove,
    });

    await serviceWorkerShell.disable();

    expect(unregister).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith("stockcontrol-shell-abc");
  });
});

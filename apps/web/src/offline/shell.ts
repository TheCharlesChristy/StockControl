import type { ShellControl } from "./engine";

/**
 * Installs, or removes, the worker that lets the app open with no signal. It is
 * only ever installed when somebody has switched offline working on for this
 * phone, because it keeps files on the device and the cookie policy says so.
 */
export const serviceWorkerShell: ShellControl = {
  async enable(): Promise<void> {
    if (!("serviceWorker" in navigator)) return;

    await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  },

  async disable(): Promise<void> {
    if ("serviceWorker" in navigator) {
      for (const registration of await navigator.serviceWorker.getRegistrations()) {
        await registration.unregister();
      }
    }

    if ("caches" in globalThis) {
      for (const name of await caches.keys()) {
        if (name.startsWith("stockcontrol-shell-")) await caches.delete(name);
      }
    }
  },
};

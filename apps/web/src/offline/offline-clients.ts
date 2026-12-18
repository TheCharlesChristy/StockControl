import { ApiClient } from "../api/ApiClient";
import { AuthRequestError, createDefaultAuthClient } from "../auth/AuthClient";
import type { AuthClient } from "../auth/auth-types";
import { OfflineEngine, type OfflineEngineOptions } from "./engine";
import { serviceWorkerShell } from "./shell";
import { createIndexedDbStorage } from "./storage";

/**
 * Lets the app open and know who is signed in when there is no signal, but only
 * on a phone where offline working has been switched on. Everywhere else this
 * passes straight through to the ordinary client.
 */
export function offlineAwareAuthClient(inner: AuthClient, engine: OfflineEngine): AuthClient {
  return {
    ...inner,

    async getSession(signal) {
      try {
        const outcome = await inner.getSession(signal);

        if (outcome !== null) engine.rememberSession(outcome);

        return outcome;
      } catch (caught) {
        /* The server answered with a refusal: that is a real answer, not a lost signal. */
        if (caught instanceof AuthRequestError || signal.aborted) throw caught;
        const saved = await engine.recallSession();

        if (saved === undefined) throw caught;
        engine.noteNetworkFailure();

        return saved;
      }
    },

    async signOut() {
      await inner.signOut();
      await engine.clearSavedData();
    },
  };
}

/** The pieces the real app is built from, wired to each other. */
export function createOfflineApp(options: Partial<OfflineEngineOptions> = {}): {
  readonly apiClient: ApiClient;
  readonly authClient: AuthClient;
  readonly engine: OfflineEngine;
} {
  const apiClient = new ApiClient();
  const engine = new OfflineEngine({
    storage: createIndexedDbStorage(),
    api: apiClient,
    shell: serviceWorkerShell,
    ...options,
  });

  apiClient.attachOffline(engine);

  return {
    apiClient,
    engine,
    authClient: offlineAwareAuthClient(createDefaultAuthClient(), engine),
  };
}

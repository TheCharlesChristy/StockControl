type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ServiceWakeOptions {
  readonly budgetMilliseconds: number;
  readonly fetchImpl?: FetchLike;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly now?: () => number;
}

export interface ServiceWakeResult {
  readonly ready: boolean;
  readonly attempts: number;
  readonly waitedMilliseconds: number;
}

const FIRST_DELAY_MILLISECONDS = 500;
const MAX_DELAY_MILLISECONDS = 4_000;
const PROBE_TIMEOUT_MILLISECONDS = 5_000;

const defaultSleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });

const probe = async (
  fetchImpl: FetchLike,
  healthUrl: string,
  timeoutMilliseconds: number,
): Promise<boolean> => {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMilliseconds);
  try {
    const response = await fetchImpl(healthUrl, { method: "GET", signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Polls a model service's health endpoint until it answers 2xx or the budget
 * runs out. Never throws: a service that stays down is reported as not ready
 * and the caller's own request then degrades its stage to `Unavailable`.
 *
 * This exists because the recognition services run with Railway's Serverless
 * setting. A request to a sleeping service is refused within milliseconds,
 * while the container it wakes takes 3 s (fusion) to 11 s (core) to listen.
 * Without this wait, the first photograph after an idle spell always came
 * back "The recognition service could not be reached" (production,
 * 4 December 2026).
 */
export const waitUntilServiceReady = async (
  healthUrl: string,
  options: ServiceWakeOptions,
): Promise<ServiceWakeResult> => {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const startedAt = now();
  const deadline = startedAt + options.budgetMilliseconds;
  let delay = FIRST_DELAY_MILLISECONDS;
  let attempts = 0;

  for (;;) {
    attempts += 1;
    // A probe never outlives the budget, so a hanging service cannot stretch
    // the job past RECOGNITION_SERVICE_WAKE_MS.
    const remaining = Math.max(1, deadline - now());
    if (await probe(fetchImpl, healthUrl, Math.min(PROBE_TIMEOUT_MILLISECONDS, remaining))) {
      return { ready: true, attempts, waitedMilliseconds: now() - startedAt };
    }
    if (now() + delay > deadline) {
      return { ready: false, attempts, waitedMilliseconds: now() - startedAt };
    }
    await sleep(delay);
    delay = Math.min(delay * 2, MAX_DELAY_MILLISECONDS);
  }
};

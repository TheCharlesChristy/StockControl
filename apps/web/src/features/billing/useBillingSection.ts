import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError } from "../../api/ApiClient";

/** Long enough that a slow background read is not asked about every second. */
export const POLL_INTERVAL_MS = 3_000;
/**
 * Ninety seconds of asking. A first-ever read of the whole month goes on in the
 * background for up to that long, and every answer in between says it is still going.
 */
const MAX_POLLS = 30;

export interface BillingSection<Value> {
  readonly data: Value | undefined;
  readonly error: ApiError | undefined;
  /** True from the request until the answer, including when older figures are on screen. */
  readonly fetching: boolean;
  /** Asks again, keeping what is on screen until the answer arrives. */
  readonly refresh: () => void;
  /** Asks again after a failure, showing the loading state in place of the error. */
  readonly retry: () => void;
}

interface State<Value> {
  readonly data: Value | undefined;
  readonly error: ApiError | undefined;
  readonly fetching: boolean;
}

function toApiError(caught: unknown): ApiError {
  return caught instanceof ApiError
    ? caught
    : new ApiError(0, "network.unreachable", "Could not reach StockControl.");
}

/**
 * One half of the Costs page, loaded on its own. `useResource` cannot do this:
 * it never says a reload is under way, so the Refresh button could not show it,
 * and it cannot ask again by itself when the server says the figures it just
 * sent are being updated behind them.
 *
 * `updating` says the answer is provisional, and the section then asks again
 * every few seconds, quietly, until the server says it is current.
 */
export function useBillingSection<Value>(
  load: (refresh: boolean, signal: AbortSignal) => Promise<Value>,
  updating?: (value: Value) => boolean,
): BillingSection<Value> {
  const [state, setState] = useState<State<Value>>({
    data: undefined,
    error: undefined,
    fetching: true,
  });
  const [request, setRequest] = useState({ id: 0, refresh: false });
  const polls = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    load(request.refresh, controller.signal)
      .then((value) => {
        if (active) {
          setState({ data: value, error: undefined, fetching: false });
        }
      })
      .catch((caught: unknown) => {
        if (active && !controller.signal.aborted) {
          setState((current) => ({
            data: current.data,
            error: toApiError(caught),
            fetching: false,
          }));
        }
      });

    return (): void => {
      active = false;
      controller.abort();
    };
  }, [load, request]);

  const ask = useCallback((refresh: boolean, quietly: boolean) => {
    if (!quietly) {
      polls.current = 0;
      setState((current) => ({ ...current, error: undefined, fetching: true }));
    }
    setRequest((current) => ({ id: current.id + 1, refresh }));
  }, []);

  const refresh = useCallback(() => {
    ask(true, false);
  }, [ask]);
  const retry = useCallback(() => {
    // After a failure the old error must not linger while the new request runs.
    setState({ data: undefined, error: undefined, fetching: true });
    ask(true, false);
  }, [ask]);

  const provisional =
    !state.fetching && state.data !== undefined && updating?.(state.data) === true;
  useEffect(() => {
    if (!provisional || polls.current >= MAX_POLLS) {
      return undefined;
    }
    const timer = setTimeout(() => {
      polls.current += 1;
      ask(false, true);
    }, POLL_INTERVAL_MS);
    return (): void => {
      clearTimeout(timer);
    };
  }, [provisional, state.data, ask]);

  return { ...state, refresh, retry };
}

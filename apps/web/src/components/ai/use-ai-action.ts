import { useCallback, useRef, useState } from "react";

import { ApiError } from "../../api/ApiClient";

export type AiActionState<Result> =
  | { readonly phase: "idle" }
  | { readonly phase: "running" }
  | { readonly phase: "done"; readonly result: Result }
  | { readonly phase: "failed"; readonly error: ApiError };

export interface AiAction<Result> {
  readonly state: AiActionState<Result>;
  /** Only ever called from a click handler: there is no automatic caller. */
  readonly press: () => void;
  readonly clear: () => void;
}

/**
 * One button press, one paid request.
 *
 * The in-flight guard is a ref rather than state so that a double click inside
 * the same render cannot start two requests: each would cost money, and the
 * second answer would silently replace the first. The failure is kept, not
 * retried — trying again is a decision for the person, who is the one paying.
 */
export function useAiAction<Result>(run: () => Promise<Result>): AiAction<Result> {
  const [state, setState] = useState<AiActionState<Result>>({ phase: "idle" });
  const inFlight = useRef(false);

  const press = useCallback((): void => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setState({ phase: "running" });
    run()
      .then((result) => {
        setState({ phase: "done", result });
      })
      .catch((caught: unknown) => {
        setState({
          phase: "failed",
          error:
            caught instanceof ApiError
              ? caught
              : new ApiError(0, "network.unreachable", "Could not reach StockControl."),
        });
      })
      .finally(() => {
        inFlight.current = false;
      });
  }, [run]);

  const clear = useCallback((): void => {
    if (!inFlight.current) {
      setState({ phase: "idle" });
    }
  }, []);

  return { state, press, clear };
}

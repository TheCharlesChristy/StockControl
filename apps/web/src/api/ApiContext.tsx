import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

import { useSignedInUserId } from "../auth/AuthContext";
import { ApiClient, ApiError } from "./ApiClient";

const ApiContext = createContext<ApiClient | null>(null);

/** Past this, a remembered answer is more likely to confuse than to help. */
const REMEMBERED_FOR_MS = 10 * 60_000;
const REMEMBERED_AT_MOST = 60;

interface RememberedAnswer {
  readonly data: unknown;
  readonly storedAt: number;
  readonly writesWhenStored: number;
}

/**
 * What each main list showed last time, so switching back to it paints at once
 * and refreshes behind the scenes instead of starting from a blank skeleton.
 *
 * It belongs to one signed-in person: a new one gets a new, empty cache, so
 * nothing one person loaded is ever painted for another.
 */
class RememberedAnswers {
  private readonly entries = new Map<string, RememberedAnswer>();

  /** `owner` is only here so a different person cannot be handed this cache: see ApiProvider. */
  public constructor(
    private readonly client: ApiClient,
    public readonly owner: string | null,
  ) {}

  public recall(key: string): unknown {
    const found = this.entries.get(key);

    if (
      found === undefined ||
      Date.now() - found.storedAt > REMEMBERED_FOR_MS ||
      found.writesWhenStored !== this.client.writeCount
    ) {
      return undefined;
    }

    return found.data;
  }

  public remember(key: string, data: unknown, writesWhenStarted: number): void {
    /* A change landed while this was loading, so it may already be out of date. */
    if (writesWhenStarted !== this.client.writeCount) {
      this.entries.delete(key);
      return;
    }

    this.entries.delete(key);
    this.entries.set(key, { data, storedAt: Date.now(), writesWhenStored: writesWhenStarted });

    if (this.entries.size > REMEMBERED_AT_MOST) {
      const oldest = this.entries.keys().next();

      if (oldest.done !== true) {
        this.entries.delete(oldest.value);
      }
    }
  }
}

const AnswersContext = createContext<RememberedAnswers | null>(null);

interface ApiProviderProps {
  readonly client?: ApiClient | undefined;
  readonly children: ReactNode;
}

export function ApiProvider({ client, children }: ApiProviderProps): ReactElement {
  const value = useMemo(() => client ?? new ApiClient(), [client]);
  const userId = useSignedInUserId();
  const answers = useMemo(() => new RememberedAnswers(value, userId), [value, userId]);

  return (
    <ApiContext value={value}>
      <AnswersContext value={answers}>{children}</AnswersContext>
    </ApiContext>
  );
}

export function useApi(): ApiClient {
  const client = use(ApiContext);

  if (client === null) {
    throw new Error("useApi must be used within an ApiProvider.");
  }

  return client;
}

export type ResourceStatus = "loading" | "ready" | "error";

export interface Resource<Value> {
  readonly status: ResourceStatus;
  readonly data: Value | undefined;
  readonly error: ApiError | undefined;
  /** Refetches while keeping the current data on screen, so nothing flashes. */
  readonly reload: () => void;
}

interface ResourceState<Value> {
  readonly status: ResourceStatus;
  readonly data: Value | undefined;
  readonly error: ApiError | undefined;
}

export interface ResourceOptions {
  /**
   * Opt in to showing what this loaded last time while it loads again. The
   * name must say everything the answer depends on (filters, page, search),
   * because two screens that share a name share an answer. Only for lists
   * someone moves between often; never for a record that is being edited.
   */
  readonly rememberAs?: string;
}

const initialState = { status: "loading", data: undefined, error: undefined } as const;

function toApiError(caught: unknown): ApiError {
  return caught instanceof ApiError
    ? caught
    : new ApiError(0, "network.unreachable", "Could not reach StockControl.");
}

/**
 * The whole data-fetching layer: load on mount, cancel on unmount, reload on
 * demand. Not a cache: it always asks the server again. With `rememberAs` it
 * may paint the previous answer first, but only if nothing has been changed
 * since and it is recent, and it is replaced as soon as the server replies —
 * a stale inventory number must never be what a person acts on.
 *
 * `load` must be stable (wrap it in useCallback); it is the effect's dependency.
 */
export function useResource<Value>(
  load: (signal: AbortSignal) => Promise<Value>,
  options: ResourceOptions = {},
): Resource<Value> {
  const { rememberAs } = options;
  const api = useApi();
  const answers = use(AnswersContext);
  const [state, setState] = useState<ResourceState<Value>>(() => {
    const remembered = rememberAs === undefined ? undefined : answers?.recall(rememberAs);

    return remembered === undefined
      ? initialState
      : { status: "ready", data: remembered as Value, error: undefined };
  });
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const writesWhenStarted = api.writeCount;
    let active = true;

    load(controller.signal)
      .then((value) => {
        if (rememberAs !== undefined) {
          answers?.remember(rememberAs, value, writesWhenStarted);
        }

        if (active) {
          setState({ status: "ready", data: value, error: undefined });
        }
      })
      .catch((caught: unknown) => {
        if (active && !controller.signal.aborted) {
          setState((current) => ({
            status: "error",
            data: current.data,
            error: toApiError(caught),
          }));
        }
      });

    return (): void => {
      active = false;
      controller.abort();
    };
  }, [load, reloadCount, api, answers, rememberAs]);

  const reload = useCallback(() => {
    setReloadCount((count) => count + 1);
  }, []);

  return { status: state.status, data: state.data, error: state.error, reload };
}

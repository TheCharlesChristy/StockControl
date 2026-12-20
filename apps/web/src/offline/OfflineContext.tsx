import {
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";

import { useAuth } from "../auth/AuthContext";
import type { OfflineEngine, OfflineState } from "./engine";

const OfflineContext = createContext<OfflineEngine | null>(null);

/** How often what is waiting is tried again while there is signal. */
const RETRY_EVERY_MS = 30_000;

const inertState: OfflineState = {
  ready: true,
  enabled: false,
  online: true,
  userId: null,
  queue: [],
  sending: false,
  sentCount: 0,
  savedCount: 0,
  savedAt: null,
  promptOpen: false,
};
const never = (): (() => void) => () => undefined;

interface OfflineProviderProps {
  readonly engine?: OfflineEngine | undefined;
  readonly children: ReactNode;
}

/**
 * Offline working is for engineers, who are the people out on sites with no
 * signal. Everybody else is told to the engine as nobody, so none of it ever
 * switches on for them.
 */
export function OfflineProvider({ engine, children }: OfflineProviderProps): ReactElement {
  const { user, session, features } = useAuth();
  const userId = user?.role === "Engineer" ? user.id : null;
  const enabled = useSyncExternalStore(
    engine?.subscribe ?? never,
    () => engine?.getSnapshot().enabled ?? false,
  );

  /*
   * The app opens with no signal by asking who was last signed in. That answer
   * is only kept once offline mode is on, so it has to be kept again at the
   * moment it is switched on, not only the next time the page loads.
   */
  useEffect(() => {
    if (engine === undefined || !enabled || session === null || userId === null) return;
    engine.rememberSession({ session, features });
  }, [engine, enabled, session, features, userId]);

  useEffect(() => {
    if (engine === undefined) return undefined;

    void engine.start();

    return (): void => engine.stop();
  }, [engine]);

  useEffect(() => {
    if (engine === undefined) return;
    void engine.setUser(userId);
  }, [engine, userId]);

  useEffect(() => {
    if (engine === undefined) return undefined;

    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void engine.flush();
    }, RETRY_EVERY_MS);
    const onVisible = (): void => {
      if (document.visibilityState === "visible") {
        void engine.flush();
        void engine.prefetch(false);
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return (): void => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [engine]);

  return <OfflineContext value={engine ?? null}>{children}</OfflineContext>;
}

export interface OfflineControls extends OfflineState {
  readonly available: boolean;
  readonly setEnabled: (enabled: boolean) => Promise<void>;
  readonly dismissPrompt: () => void;
  readonly flush: () => Promise<void>;
  readonly discard: (id: string) => Promise<void>;
}

const noop = (): Promise<void> => Promise.resolve();

/** The state of offline working, and what can be done about it. Inert without a provider. */
export function useOffline(): OfflineControls {
  const engine = use(OfflineContext);
  const subscribe = useMemo(() => engine?.subscribe ?? never, [engine]);
  const state = useSyncExternalStore(subscribe, () => engine?.getSnapshot() ?? inertState);

  return useMemo<OfflineControls>(
    () =>
      engine === null
        ? {
            ...state,
            available: false,
            setEnabled: noop,
            dismissPrompt: () => undefined,
            flush: noop,
            discard: noop,
          }
        : {
            ...state,
            available: state.userId !== null,
            setEnabled: (enabled) => engine.setEnabled(enabled),
            dismissPrompt: () => engine.dismissPrompt(),
            flush: () => engine.flush(),
            discard: (id) => engine.discard(id),
          },
    [engine, state],
  );
}

/**
 * Asks a screen to load again when saved actions have just been sent. What it
 * shows was read before they reached the server, so without this the numbers
 * stay as they were until the person reloads, and a second collect looks needed.
 */
export function useReloadWhenSent(reload: () => unknown): void {
  const { sentCount } = useOffline();
  const seen = useRef(sentCount);

  useEffect(() => {
    if (sentCount === seen.current) return;
    seen.current = sentCount;
    void reload();
  }, [sentCount, reload]);
}

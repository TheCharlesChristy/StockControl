import type { SessionOutcome } from "../auth/auth-types";
import { ApiError, type ApiClient, type OfflineHooks } from "../api/ApiClient";
import type { CacheEntry, OfflineStorage, QueuedCommand } from "./storage";

/** An offline spell ends only once the phone has been back online this long. */
export const OFFLINE_SPELL_GAP_MS = 5 * 60 * 1_000;
/** How long between looks at whether signal has really returned. */
const PROBE_INTERVAL_MS = 10_000;
/** How long saved pages are considered worth refreshing again. */
const PREFETCH_EVERY_MS = 10 * 60 * 1_000;
/** What the scan sheet asks for: three jobs as buttons, and one more to know there are others. */
const SCAN_SHEET_JOBS = 4;
/** The Stock page's first page. */
const STOCK_PAGE_SIZE = 25;
/** How many items get their full record saved ahead of time. */
const PREFETCH_ITEM_LIMIT = 60;

/**
 * A server that is restarting, overloaded or behind a proxy that has lost it
 * answers 5xx, 408 or 429. Nothing is wrong with the saved action itself, and
 * sending it again is safe because the same command id comes with it.
 */
const isTemporary = (error: ApiError): boolean =>
  error.status >= 500 || error.status === 408 || error.status === 429;

/**
 * After this many temporary failures in a row the action is shown to the person
 * rather than retried quietly for ever: a server that has answered 5xx to the
 * same action for several minutes is not going to be fixed by waiting.
 */
const TEMPORARY_FAILURES_BEFORE_ATTENTION = 10;

const ENABLED = "enabled";
const SESSION_KEY = "session";

export interface OfflineState {
  /** Whether the saved settings have been read yet. */
  readonly ready: boolean;
  /** This phone has been set up to work offline. */
  readonly enabled: boolean;
  readonly online: boolean;
  readonly userId: string | null;
  /** What this person has waiting to send, oldest first. */
  readonly queue: readonly QueuedCommand[];
  readonly sending: boolean;
  /** How many were sent since the app opened, so the screen can say so once. */
  readonly sentCount: number;
  /** How many were saved since the app opened, so the screen can say so once. */
  readonly savedCount: number;
  /** When the saved copy of the data was last refreshed. */
  readonly savedAt: string | null;
  /** Whether the question about working offline should be on screen. */
  readonly promptOpen: boolean;
}

export interface OfflineEngineOptions {
  readonly storage: OfflineStorage;
  readonly api: ApiClient;
  readonly now?: () => number;
  /** For tests: stands in for the browser's own online flag and events. */
  readonly browser?: BrowserConnectivity;
  readonly shell?: ShellControl;
  /** Looks for the server the way a person's phone would. */
  readonly probe?: () => Promise<boolean>;
}

export interface BrowserConnectivity {
  isOnline(): boolean;
  subscribe(listener: (online: boolean) => void): () => void;
}

/** What turns the app into something that loads with no network. */
export interface ShellControl {
  enable(): Promise<void>;
  disable(): Promise<void>;
}

const defaultBrowser: BrowserConnectivity = {
  isOnline: () => navigator.onLine,
  subscribe: (listener) => {
    const up = (): void => listener(true);
    const down = (): void => listener(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);

    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  },
};

const defaultProbe = async (): Promise<boolean> => {
  try {
    await fetch("/health", {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });

    return true;
  } catch {
    return false;
  }
};

const initialState: OfflineState = {
  ready: false,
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

/**
 * Everything about working without signal that is not a screen: whether this
 * phone is set up for it, whether the network is there, what has been saved
 * for later, and what is waiting to be sent.
 */
export class OfflineEngine implements OfflineHooks {
  private state: OfflineState = initialState;
  private readonly listeners = new Set<() => void>();
  private readonly storage: OfflineStorage;
  private readonly api: ApiClient;
  private readonly now: () => number;
  private readonly browser: BrowserConnectivity;
  private readonly shell: ShellControl | undefined;
  private readonly probe: () => Promise<boolean>;

  /** When the current stretch of being online began; null while offline. */
  private onlineSince: number | null;
  /** Inside an offline spell: from dropping offline until a long enough spell back online. */
  private spellActive = false;
  /** The question has been put, or answered, in this spell. */
  private spellAsked = false;
  private probeTimer: ReturnType<typeof setInterval> | undefined;
  private flushing: Promise<void> | undefined;
  private lastPrefetch = 0;
  private unsubscribeBrowser: (() => void) | undefined;
  private started: Promise<void> | undefined;
  private reachable = true;
  /** Temporary failures per saved action since the app opened. */
  private readonly temporaryFailures = new Map<string, number>();

  public constructor(options: OfflineEngineOptions) {
    this.storage = options.storage;
    this.api = options.api;
    this.now = options.now ?? Date.now;
    this.browser = options.browser ?? defaultBrowser;
    this.shell = options.shell;
    this.probe = options.probe ?? defaultProbe;
    this.onlineSince = this.now();
  }

  /* ---- reading the state from a screen ---- */

  public readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  public readonly getSnapshot = (): OfflineState => this.state;

  private set(patch: Partial<OfflineState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  /* ---- OfflineHooks, which the API client calls ---- */

  public get active(): boolean {
    return this.state.enabled && this.state.userId !== null;
  }

  public get knownOffline(): boolean {
    return !this.state.online;
  }

  public remember(key: string, data: unknown): void {
    const userId = this.state.userId;

    if (!this.state.enabled || userId === null) return;
    const savedAt = new Date(this.now()).toISOString();

    void this.storage
      .putCache({ key, userId, savedAt, data })
      .then(() => {
        if (this.state.savedAt === null || savedAt > this.state.savedAt) this.set({ savedAt });
      })
      .catch(() => {
        /* Out of room or blocked: the app works the same, it just cannot be used offline. */
      });
  }

  public async recall(key: string): Promise<unknown> {
    if (!this.state.enabled) return undefined;
    const entry = await this.storage.getCache(key).catch(() => undefined);

    return entry !== undefined && entry.userId === this.state.userId ? entry.data : undefined;
  }

  public noteNetworkFailure(): void {
    this.reachable = false;
    this.goOffline();
  }

  public noteReachable(): void {
    if (this.reachable && this.state.online) return;
    this.reachable = true;
    this.goOnline();
  }

  public async enqueue(command: {
    readonly id: string;
    readonly kind: QueuedCommand["kind"];
    readonly path: string;
    readonly body: Readonly<Record<string, unknown>>;
    readonly summary: string;
    readonly performedAt: string;
  }): Promise<void> {
    const userId = this.state.userId;

    if (userId === null) return;
    const queued: QueuedCommand = { ...command, userId, status: "waiting", problem: null };

    await this.storage.putQueued(queued);
    this.set({ queue: [...this.state.queue, queued], savedCount: this.state.savedCount + 1 });
    /* The first try may have reached the server. Starting the check now finds out. */
    this.watchForSignal();
  }

  /* ---- starting up and who is signed in ---- */

  public start(): Promise<void> {
    this.started ??= (async (): Promise<void> => {
      const enabled = (await this.storage.getSetting(ENABLED).catch(() => undefined)) === true;
      const online = this.browser.isOnline();

      this.unsubscribeBrowser = this.browser.subscribe((isUp) => {
        if (isUp) {
          this.watchForSignal(true);
        } else {
          this.goOffline();
        }
      });
      this.set({ ready: true, enabled, online });
      if (!online) this.beginSpell();
      if (enabled) await this.shell?.enable().catch(() => undefined);
    })();

    return this.started;
  }

  public stop(): void {
    this.unsubscribeBrowser?.();
    if (this.probeTimer !== undefined) clearInterval(this.probeTimer);
    this.probeTimer = undefined;
  }

  /** Who is signed in, so saved data is only ever shown to the person it was saved for. */
  public async setUser(userId: string | null): Promise<void> {
    await this.start();
    if (userId === this.state.userId) return;

    this.set({ userId, queue: [], savedAt: null });
    if (userId === null) return;

    const queue = (await this.storage.listQueue().catch(() => [])).filter(
      (command) => command.userId === userId,
    );

    this.set({ queue });
    this.askIfDue();
    if (this.state.enabled && this.state.online) void this.afterOnline();
  }

  /* ---- the choice to work offline ---- */

  public async setEnabled(enabled: boolean): Promise<void> {
    await this.storage.setSetting(ENABLED, enabled).catch(() => undefined);
    this.spellAsked = true;
    this.set({ enabled, promptOpen: false });

    if (enabled) {
      await this.shell?.enable().catch(() => undefined);
      if (this.state.online) void this.prefetch(true);
    } else {
      await this.shell?.disable().catch(() => undefined);
      await this.storage.wipe().catch(() => undefined);
      this.set({ queue: [], savedAt: null });
    }
  }

  /** "Not now" on the question: it does not come back until the next offline spell. */
  public dismissPrompt(): void {
    this.set({ promptOpen: false });
  }

  /* ---- what the connection is doing ---- */

  private goOffline(): void {
    if (!this.state.online) return;

    this.set({ online: false });
    this.beginSpell();
    this.watchForSignal();
  }

  /**
   * A spell is the stretch from losing signal until the phone has been back
   * for several minutes. A phone in and out of signal every half minute is one
   * long spell, not a dozen, so the question about working offline is put once
   * and not over and over.
   */
  private beginSpell(): void {
    const stillTheSameSpell =
      this.spellActive &&
      this.onlineSince !== null &&
      this.now() - this.onlineSince < OFFLINE_SPELL_GAP_MS;

    if (!stillTheSameSpell) {
      this.spellActive = true;
      this.spellAsked = false;
    }
    this.onlineSince = null;
    this.askIfDue();
  }

  /**
   * Asks only while offline, only once a spell, and only of somebody who is
   * signed in and has not already chosen. Called again when a person signs in,
   * because the spell may have begun before they did.
   */
  public askIfDue(): void {
    const { online, enabled, userId } = this.state;

    if (online || enabled || userId === null || !this.spellActive || this.spellAsked) return;

    this.spellAsked = true;
    this.set({ promptOpen: true });
  }

  private goOnline(): void {
    if (this.state.online) return;

    this.onlineSince = this.now();
    this.set({ online: true, promptOpen: false });
    if (this.probeTimer !== undefined) clearInterval(this.probeTimer);
    this.probeTimer = undefined;
    void this.afterOnline();
  }

  /**
   * Asks the server whether it can really be reached. The browser's own flag
   * says "connected to a network", which is not the same as "can reach us":
   * a phone on one bar of signal in a basement is connected and cannot.
   */
  private watchForSignal(immediately = false): void {
    const check = (): void => {
      void this.probe().then((reachable) => {
        if (reachable) {
          this.reachable = true;
          this.goOnline();
        }
      });
    };

    if (immediately) check();
    if (this.probeTimer === undefined && !this.state.online) {
      this.probeTimer = setInterval(check, PROBE_INTERVAL_MS);
    }
  }

  private async afterOnline(): Promise<void> {
    await this.flush();
    if (this.state.enabled) await this.prefetch(false);
  }

  /* ---- sending what was saved ---- */

  public flush(): Promise<void> {
    this.flushing ??= this.sendAll().finally(() => {
      this.flushing = undefined;
    });

    return this.flushing;
  }

  private async sendAll(): Promise<void> {
    const userId = this.state.userId;

    if (userId === null || !this.state.online) return;
    const waiting = this.state.queue.filter((command) => command.status === "waiting");

    if (waiting.length === 0) return;
    this.set({ sending: true });

    try {
      for (const command of waiting) {
        try {
          await this.api.sendQueued(command.path, command.body, command.id, command.performedAt);
          await this.storage.deleteQueued(command.id);
          this.temporaryFailures.delete(command.id);
          this.set({
            queue: this.state.queue.filter((entry) => entry.id !== command.id),
            sentCount: this.state.sentCount + 1,
          });
        } catch (caught) {
          if (!(caught instanceof ApiError)) {
            /* Lost the signal again part-way: the rest keep their place in the queue. */
            this.noteNetworkFailure();

            return;
          }
          /* Not signed in any more: nothing here is wrong, it just cannot be sent yet. */
          if (caught.isUnauthenticated) return;

          /*
           * The server could not take it just now, which says nothing about the
           * action. Keep it, and everything behind it, in order; the next
           * attempt comes from the timer, from signal returning, or from the
           * app being opened again.
           */
          if (isTemporary(caught)) {
            const failures = (this.temporaryFailures.get(command.id) ?? 0) + 1;

            this.temporaryFailures.set(command.id, failures);
            if (failures < TEMPORARY_FAILURES_BEFORE_ATTENTION) return;
          }

          const refused: QueuedCommand = {
            ...command,
            status: "needs-attention",
            problem: caught.message,
          };
          await this.storage.putQueued(refused);
          this.set({
            queue: this.state.queue.map((entry) => (entry.id === command.id ? refused : entry)),
          });
        }
      }
    } finally {
      this.set({ sending: false });
    }
  }

  /** Gives up on something the server refused, after the person has read why. */
  public async discard(id: string): Promise<void> {
    await this.storage.deleteQueued(id);
    this.set({ queue: this.state.queue.filter((entry) => entry.id !== id) });
  }

  /* ---- saving the pages an engineer needs ahead of time ---- */

  public async prefetch(force: boolean): Promise<void> {
    const userId = this.state.userId;

    if (userId === null || !this.state.enabled || !this.state.online) return;
    if (!force && this.now() - this.lastPrefetch < PREFETCH_EVERY_MS) return;
    this.lastPrefetch = this.now();

    try {
      const api = this.api;
      const itemIds = new Set<string>();
      /*
       * Saved under the exact question each screen asks, because a saved answer
       * is found by its question. The Jobs page asks for all of a person's open
       * jobs, the scan sheet for the first few, and the Stock page for its first
       * page. A screen that asks something else has nothing saved and says so.
       */
      const mine = { status: "Open", assignedTo: userId } as const;
      const { jobs } = await api.listJobs(mine);

      await api.listJobs({ ...mine, limit: SCAN_SHEET_JOBS });

      for (const summary of jobs) {
        const job = await api.getJob(summary.id);

        for (const line of job.reservations) itemIds.add(line.itemId);
        for (const line of job.jobSiteStock)
          if (line.itemId !== undefined) itemIds.add(line.itemId);
      }

      const vans = await api.listVans();

      for (const summary of vans) {
        const van = await api.getVan(summary.id);

        for (const line of van.lines) itemIds.add(line.itemId);
      }

      await api.listLocations();
      await api.dashboard();
      await api.listItems({ limit: STOCK_PAGE_SIZE, offset: 0 });

      for (const id of [...itemIds].slice(0, PREFETCH_ITEM_LIMIT)) {
        const item = await api.getItem(id);

        /* A scan finds an item by what is printed on it, so each way of finding it is saved too. */
        for (const code of [item.reference, item.barcode, item.partNumber]) {
          if (code !== null && code.length > 0) {
            this.remember(`/api/v1/items/lookup?code=${encodeURIComponent(code)}`, { item });
          }
        }
      }
    } catch {
      /* Signal went again, or the person signed out: what was saved is still good. */
      this.lastPrefetch = 0;
    }
  }

  /* ---- the sign-in screen's copy of who you are ---- */

  public rememberSession(outcome: SessionOutcome): void {
    if (!this.state.enabled) return;
    void this.storage
      .putCache({
        key: SESSION_KEY,
        userId: outcome.session.user.id,
        savedAt: new Date(this.now()).toISOString(),
        data: outcome,
      })
      .catch(() => undefined);
  }

  /** Who this phone last saw signed in, for opening the app with no signal. */
  public async recallSession(): Promise<SessionOutcome | undefined> {
    await this.start();
    if (!this.state.enabled) return undefined;
    const entry: CacheEntry | undefined = await this.storage
      .getCache(SESSION_KEY)
      .catch(() => undefined);

    if (entry === undefined) return undefined;
    const outcome = entry.data as SessionOutcome;

    /* The screens ask for saved pages before the sign-in has been passed down, so say who it is now. */
    if (outcome.session.user.role === "Engineer") await this.setUser(outcome.session.user.id);

    return outcome;
  }

  /** Signing out takes the saved pages with it. What is waiting to be sent stays, and goes when they sign in again. */
  public async clearSavedData(): Promise<void> {
    await this.storage.clearCache().catch(() => undefined);
    this.set({ savedAt: null });
    this.lastPrefetch = 0;
  }
}

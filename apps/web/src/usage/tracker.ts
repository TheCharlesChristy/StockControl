import {
  USAGE_BATCH_LIMIT,
  usageControls,
  usageScreens,
  type UsageControl,
  type UsageSearch,
  type UsageErrorKind,
  type UsageEventBatch,
  type UsageEventInput,
  type UsageScreen,
  type UsageTask,
} from "@stockcontrol/contracts";

/*
 * The browser half of anonymous usage counting.
 *
 * Nothing here knows who the person is, and nothing is stored on the device:
 * the visit code and the queue live in memory and go when the tab does. That
 * is deliberate. A counter that wrote an identifier to the browser would need
 * consent where one that does not is covered by the statistical-purposes
 * exception, and the counts are no less useful for forgetting the person.
 */

const FLUSH_AFTER = 20;
const FLUSH_EVERY_MS = 15_000;
/* Three presses this close together mean the person is asking again. */
const REPEAT_TAPS = 3;
const REPEAT_WINDOW_MS = 2_000;
/* A task opened and closed faster than a person can read it was a stray press or a double mount, not an attempt. */
const MIN_REAL_ATTEMPT_MS = 400;
const VISIT_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export type UsageSender = (batch: UsageEventBatch, keepalive: boolean) => Promise<unknown>;

export interface TaskHandle {
  /** The person got to the end. Counted once; later calls do nothing. */
  readonly done: () => void;
  /** Left without finishing. Counted once, and not at all if the task was already done. */
  readonly abandon: () => void;
}

const NO_TASK: TaskHandle = { done: () => undefined, abandon: () => undefined };

const newVisitCode = (): string => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => VISIT_ALPHABET.charAt(byte % VISIT_ALPHABET.length)).join("");
};

export class UsageTracker {
  private send: UsageSender | null = null;
  private active = false;
  private visit = newVisitCode();
  private queue: UsageEventInput[] = [];
  private screen: UsageScreen | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly recentTaps = new Map<UsageControl, number[]>();

  public constructor(private readonly now: () => number = () => Date.now()) {}

  /**
   * Switched on only once the server has said this person has not opted out.
   * Switching off discards anything not yet sent: an objection takes effect
   * now, not after the next flush.
   */
  public configure(send: UsageSender | null, active: boolean): void {
    this.send = send;
    this.active = active && send !== null;

    if (!this.active) {
      this.queue = [];
      this.recentTaps.clear();
      this.clearTimer();
      return;
    }

    /* A new sign-in is a new visit, so one person's events never join another's. */
    this.visit = newVisitCode();
  }

  public get isActive(): boolean {
    return this.active;
  }

  public viewed(screen: UsageScreen): void {
    this.screen = screen;
    this.add({ kind: "view", screen });
  }

  public tapped(control: UsageControl): void {
    const screen = this.screen;
    if (screen === null) return;
    this.add({ kind: "tap", screen, control });

    const at = this.now();
    const recent = [...(this.recentTaps.get(control) ?? []), at].filter(
      (when) => at - when <= REPEAT_WINDOW_MS,
    );

    if (recent.length >= REPEAT_TAPS) {
      this.add({ kind: "repeat_tap", screen, control });
      this.recentTaps.delete(control);
    } else {
      this.recentTaps.set(control, recent);
    }
  }

  public searched(search: UsageSearch, found: boolean): void {
    if (this.screen === null) return;
    this.add({ kind: found ? "search_found" : "search_empty", screen: this.screen, search });
  }

  public failed(errorKind: UsageErrorKind): void {
    if (this.screen === null) return;
    this.add({ kind: "error", screen: this.screen, errorKind });
  }

  public startTask(task: UsageTask): TaskHandle {
    const screen = this.screen;
    if (!this.active || screen === null) return NO_TASK;

    const startedAt = this.now();
    let settled = false;
    this.add({ kind: "task_start", screen, task });

    return {
      done: () => {
        if (settled) return;
        settled = true;
        this.add({ kind: "task_done", screen, task, durationMs: this.now() - startedAt });
      },
      abandon: () => {
        if (settled) return;
        settled = true;
        if (this.now() - startedAt < MIN_REAL_ATTEMPT_MS) {
          this.remove(task);
          return;
        }
        this.add({ kind: "task_abandon", screen, task });
      },
    };
  }

  /** Sends what is waiting. `leaving` lets the request survive the page closing. */
  public flush(leaving = false): void {
    this.clearTimer();
    const send = this.send;
    if (!this.active || send === null || this.queue.length === 0) return;

    const events = this.queue.splice(0, USAGE_BATCH_LIMIT);
    /* Counts are not worth a retry: a failed send is dropped rather than queued up behind the next. */
    void Promise.resolve(send({ visit: this.visit, events }, leaving)).catch(() => undefined);

    if (this.queue.length > 0) this.flush(leaving);
  }

  private add(event: UsageEventInput): void {
    if (!this.active) return;
    this.queue.push(event);

    if (this.queue.length >= FLUSH_AFTER) {
      this.flush();
    } else if (this.timer === null) {
      this.timer = setTimeout(() => this.flush(), FLUSH_EVERY_MS);
    }
  }

  /** Takes back the start of a task that turned out not to be a real attempt. */
  private remove(task: UsageTask): void {
    for (let index = this.queue.length - 1; index >= 0; index -= 1) {
      const event = this.queue[index];
      if (event?.kind === "task_start" && event.task === task) {
        this.queue.splice(index, 1);
        return;
      }
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}

/** The one counter the app uses. It does nothing until the layer configures it. */
export const usage = new UsageTracker();

/** The screen a path belongs to, by the route's shape. Null for anywhere not on the list. */
export const screenForPath = (pathname: string): UsageScreen | null => {
  const parts = pathname.split("/").filter((part) => part.length > 0);
  let best: UsageScreen | null = null;

  for (const candidate of Object.keys(usageScreens) as UsageScreen[]) {
    const template = candidate.split("/").filter((part) => part.length > 0);
    if (template.length !== parts.length) continue;

    const matches = template.every((part, index) => part.startsWith(":") || part === parts[index]);
    /* A fixed segment beats a parameter: /inventory/import is a page of its own, not an item. */
    const fixed = template.filter((part) => !part.startsWith(":")).length;
    const bestFixed =
      best === null
        ? -1
        : best.split("/").filter((part) => part.length > 0 && !part.startsWith(":")).length;

    if (matches && fixed > bestFixed) best = candidate;
  }

  return best;
};

/** Reads the control name off the nearest tagged ancestor, if it is on the list. */
export const controlOf = (target: EventTarget | null): UsageControl | null => {
  if (!(target instanceof Element)) return null;
  const name = target.closest("[data-track]")?.getAttribute("data-track");
  return name !== null && name !== undefined && Object.hasOwn(usageControls, name)
    ? (name as UsageControl)
    : null;
};

export const errorKindForStatus = (status: number): UsageErrorKind => {
  if (status === 404) return "not-found";
  if (status === 409) return "conflict";
  if (status === 401 || status === 403) return "permission";
  if (status >= 500) return "server";
  return "refused";
};

import { summarise, type GoodsLine } from "./goods-in";

/**
 * What an intake looks like in the list: one line a person can read at a
 * glance, and a tone that says whether to look at it now.
 *
 *  - working: something is being read or added and nobody needs to do anything
 *  - you:     it is waiting for a press or a decision from the person
 *  - idle:    nothing in it yet
 *  - done:    everything that was in it has been added
 */
export type IntakeTone = "working" | "you" | "idle" | "done";

export interface IntakeStatus {
  readonly tone: IntakeTone;
  readonly text: string;
  /** Lines that need a decision, so another intake can say "2 need you". */
  readonly needsYou: number;
}

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

/**
 * Works in order of what the person can do about it. Anything the machine is
 * busy with comes first, because pressing nothing is the right response to it;
 * then what is waiting on them.
 */
export const intakeStatus = (lines: readonly GoodsLine[]): IntakeStatus => {
  const summary = summarise(lines);
  const needsYou = summary.needAttention.length;
  const adding = lines.filter((line) => line.phase === "Adding").length;

  if (adding > 0) {
    return {
      tone: "working",
      text: `Adding ${String(summary.added)} of ${String(summary.added + adding)}`,
      needsYou,
    };
  }

  if (summary.working > 0) {
    const sent = lines.filter(
      (line) =>
        line.phase === "Sending" ||
        line.phase === "Reading" ||
        (line.sessionId !== null && line.phase !== "Added" && line.photos.length > 0),
    ).length;
    return {
      tone: "working",
      text: `Reading ${String(summary.working)} of ${String(Math.max(sent, summary.working))}`,
      needsYou,
    };
  }

  if (needsYou > 0) {
    return {
      tone: "you",
      text: `${String(needsYou)} ${plural(needsYou, "needs", "need")} you`,
      needsYou,
    };
  }

  if (summary.toIdentify.length > 0) {
    const count = summary.toIdentify.length;
    return {
      tone: "you",
      text: `${String(count)} ${plural(count, "photo", "photos")} ready to send`,
      needsYou,
    };
  }

  if (summary.ready.length > 0) {
    return { tone: "you", text: `${String(summary.ready.length)} ready to add`, needsYou };
  }

  if (summary.added > 0) {
    return {
      tone: "done",
      text: `${String(summary.added)} ${plural(summary.added, "item", "items")} added`,
      needsYou,
    };
  }

  return { tone: "idle", text: "Nothing on it yet", needsYou };
};

const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

const sameDay = (left: Date, right: Date): boolean =>
  left.getFullYear() === right.getFullYear() &&
  left.getMonth() === right.getMonth() &&
  left.getDate() === right.getDate();

/** "14:20 today", "yesterday 16:40" or "3 Dec 08:10". */
export const whenText = (iso: string, now: Date = new Date()): string => {
  const at = new Date(iso);
  const time = timeFormat.format(at);
  if (sameDay(at, now)) return `${time} today`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(at, yesterday)) return `yesterday ${time}`;
  return `${dayFormat.format(at)} ${time}`;
};

/**
 * The name a person gave it, or else the store and the time, which is what
 * tells two unnamed intakes apart in a list.
 */
export const intakeName = (
  label: string | null,
  storeName: string | null,
  createdAt: string,
  now: Date = new Date(),
): string => {
  if (label !== null && label.trim().length > 0) return label;
  const time = whenText(createdAt, now);
  return storeName === null ? `New intake · ${time}` : `${storeName} · ${time}`;
};

export const historyStatusText = (
  addedCount: number,
  closedAt: string | null,
  now: Date = new Date(),
): string =>
  `${String(addedCount)} ${plural(addedCount, "item", "items")} added${
    closedAt === null ? "" : ` · ${whenText(closedAt, now)}`
  }`;

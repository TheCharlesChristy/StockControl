import {
  USAGE_BATCH_LIMIT,
  usageControls,
  usageErrorKinds,
  usageEventKinds,
  usageScreens,
  usageSearches,
  usageTasks,
  type UsageControl,
  type UsageErrorKind,
  type UsageEventInput,
  type UsageEventKind,
  type UsageScreen,
  type UsageSearch,
  type UsageTask,
} from "@stockcontrol/contracts";

const VISIT = /^[a-z0-9]{8,24}$/u;
const ONE_DAY_MS = 86_400_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const inList = <Key extends string>(
  list: Readonly<Record<Key, unknown>>,
  value: unknown,
): value is Key => typeof value === "string" && Object.hasOwn(list, value);

export interface ParsedUsageBatch {
  readonly visit: string;
  readonly events: readonly UsageEventInput[];
}

/**
 * Keeps only what the lists allow. A batch that is not even shaped like one is
 * refused, but a single event that names something unknown is dropped without
 * a fuss: an older tab and a newer server will disagree about a control now
 * and then, and that is no reason to lose the rest.
 *
 * Each kind carries only the fields that make sense for it, so a client that
 * sent an extra one, by mistake or otherwise, leaves it behind here.
 */
export const parseUsageBatch = (raw: unknown): ParsedUsageBatch | null => {
  if (!isRecord(raw) || typeof raw["visit"] !== "string" || !VISIT.test(raw["visit"])) return null;
  const list = raw["events"];
  if (!Array.isArray(list) || list.length > USAGE_BATCH_LIMIT) return null;

  const events: UsageEventInput[] = [];

  for (const candidate of list as readonly unknown[]) {
    const event = parseEvent(candidate);
    if (event !== null) events.push(event);
  }

  return { visit: raw["visit"], events };
};

const parseEvent = (raw: unknown): UsageEventInput | null => {
  if (!isRecord(raw)) return null;
  const kind = raw["kind"];
  if (typeof kind !== "string" || !(usageEventKinds as readonly string[]).includes(kind)) {
    return null;
  }
  if (!inList<UsageScreen>(usageScreens, raw["screen"])) return null;
  const screen = raw["screen"];
  const eventKind = kind as UsageEventKind;

  switch (eventKind) {
    case "view":
      return { kind: eventKind, screen };
    case "tap":
    case "repeat_tap":
      return inList<UsageControl>(usageControls, raw["control"])
        ? { kind: eventKind, screen, control: raw["control"] }
        : null;
    case "search_found":
    case "search_empty":
      return inList<UsageSearch>(usageSearches, raw["search"])
        ? { kind: eventKind, screen, search: raw["search"] }
        : null;
    case "task_start":
    case "task_abandon":
      return inList<UsageTask>(usageTasks, raw["task"])
        ? { kind: eventKind, screen, task: raw["task"] }
        : null;
    case "task_done": {
      const duration = raw["durationMs"];
      return inList<UsageTask>(usageTasks, raw["task"]) &&
        typeof duration === "number" &&
        Number.isFinite(duration) &&
        duration >= 0
        ? {
            kind: eventKind,
            screen,
            task: raw["task"],
            durationMs: Math.min(Math.round(duration), ONE_DAY_MS),
          }
        : null;
    }
    case "error":
      return inList<UsageErrorKind>(usageErrorKinds, raw["errorKind"])
        ? { kind: eventKind, screen, errorKind: raw["errorKind"] }
        : null;
  }
};

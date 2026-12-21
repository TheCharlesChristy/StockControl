import {
  USAGE_MINIMUM_GROUP,
  usageControls,
  usageErrorKinds,
  usageScreens,
  usageSearches,
  usageTasks,
  type UsageControl,
  type UsageErrorKind,
  type UsageScreen,
  type UsageSearch,
  type UsageSuggestion,
  type UsageSuggestionSeverity,
  type UsageTask,
} from "@stockcontrol/contracts";

export interface TaskAggregate {
  readonly task: UsageTask;
  readonly started: number;
  readonly done: number;
  readonly abandoned: number;
  readonly medianMs: number | null;
  readonly phoneDone: number;
  readonly phoneMedianMs: number | null;
  readonly desktopDone: number;
  readonly desktopMedianMs: number | null;
}

export interface RepeatTapAggregate {
  readonly screen: UsageScreen;
  readonly control: UsageControl;
  readonly count: number;
  readonly phoneCount: number;
}

export interface ErrorAggregate {
  readonly screen: UsageScreen;
  readonly errorKind: UsageErrorKind;
  readonly count: number;
}

export interface SearchAggregate {
  readonly control: UsageSearch;
  readonly found: number;
  readonly empty: number;
}

export interface UsageAggregates {
  readonly days: number;
  readonly visits: number;
  readonly tasks: readonly TaskAggregate[];
  readonly repeatTaps: readonly RepeatTapAggregate[];
  readonly errors: readonly ErrorAggregate[];
  readonly searches: readonly SearchAggregate[];
  readonly screenViews: ReadonlyMap<UsageScreen, number>;
  readonly controlTaps: ReadonlyMap<UsageControl, number>;
}

const SEVERITY_ORDER: Readonly<Record<UsageSuggestionSeverity, number>> = {
  high: 0,
  medium: 1,
  low: 2,
};

/** Below this many visits the quiet controls are probably just quiet weeks. */
const VISITS_BEFORE_JUDGING_QUIET = 100;

const percent = (part: number, whole: number): number => Math.round((part / whole) * 100);

export const formatSeconds = (milliseconds: number): string => {
  const seconds = Math.round(milliseconds / 1000);
  return seconds < 60
    ? `${String(seconds)}s`
    : `${String(Math.floor(seconds / 60))}m ${String(seconds % 60)}s`;
};

/* What to try first, for a task people leave. Said once here so the wording is reviewed in one place. */
const LEAVING_ADVICE: Readonly<Record<UsageTask, string>> = {
  "take-to-site":
    "Choose the store for them when the item is held in only one place, and show how much is held before asking for an amount.",
  "bring-back":
    "Start with the amount already filled in and the store they took it from, so most people only have to press the button.",
  "finish-job":
    "Ask for less on the first screen. Offer the leftover stock as one tick-list and move anything optional to after the job is finished.",
};

const ERROR_ADVICE: Readonly<Record<UsageErrorKind, string>> = {
  refused:
    "Say what is missing before they press the button, and keep what they typed when the answer comes back.",
  "not-found":
    "Check the link or list that sent them there is up to date, and say plainly what to do next.",
  conflict: "Say who changed it and offer a one-press refresh that keeps what they were doing.",
  permission:
    "Hide or explain the button for a role that cannot use it, rather than refusing afterwards.",
  server: "Look at the server logs for that screen; people cannot fix this one.",
  offline:
    "Check the screen says clearly that the change is saved on the phone and will be sent later.",
};

const make = (
  id: string,
  severity: UsageSuggestionSeverity,
  title: string,
  seen: string,
  suggestion: string,
  days: number,
): UsageSuggestion => ({
  id,
  severity,
  title,
  seen,
  suggestion,
  brief: `Usage statistics for the last ${String(days)} days: ${title}. ${seen} Suggested change: ${suggestion}`,
});

/**
 * Plain rules over the counts, and nothing cleverer. A rule that cannot say
 * why it fired is a rule nobody can argue with, and the figures are small
 * enough that a human reading them would reach the same place. Every rule
 * needs the minimum group before it speaks, so a suggestion can never be
 * built on a handful of presses that might all be one colleague.
 */
export const buildSuggestions = (input: UsageAggregates): readonly UsageSuggestion[] => {
  const found: UsageSuggestion[] = [];
  const { days } = input;

  for (const task of input.tasks) {
    const label = usageTasks[task.task].label;
    const target = usageTasks[task.task].targetSeconds * 1000;

    if (task.started >= USAGE_MINIMUM_GROUP) {
      const rate = task.abandoned / task.started;
      if (rate >= 0.2) {
        found.push(
          make(
            `leave-${task.task}`,
            rate >= 0.3 ? "high" : "medium",
            `${String(percent(task.abandoned, task.started))}% of the time, "${label}" is left unfinished`,
            `Started ${String(task.started)} times, left ${String(task.abandoned)} times, in ${String(days)} days.`,
            LEAVING_ADVICE[task.task],
            days,
          ),
        );
      }
    }

    if (
      task.done >= USAGE_MINIMUM_GROUP &&
      task.medianMs !== null &&
      task.medianMs > target * 1.5
    ) {
      found.push(
        make(
          `slow-${task.task}`,
          task.medianMs > target * 2 ? "medium" : "low",
          `"${label}" takes longer than it should`,
          `The usual time is ${formatSeconds(task.medianMs)}; the aim is ${formatSeconds(target)}.`,
          "Count the taps it takes and remove the ones that only confirm something obvious.",
          days,
        ),
      );
    }

    if (
      task.phoneDone >= USAGE_MINIMUM_GROUP &&
      task.desktopDone >= USAGE_MINIMUM_GROUP &&
      task.phoneMedianMs !== null &&
      task.desktopMedianMs !== null &&
      task.phoneMedianMs > task.desktopMedianMs * 1.5
    ) {
      found.push(
        make(
          `phone-${task.task}`,
          "low",
          `"${label}" is much slower on a phone`,
          `${formatSeconds(task.phoneMedianMs)} on a phone against ${formatSeconds(task.desktopMedianMs)} on a computer.`,
          "Look at it on a phone: bigger buttons, fewer fields on screen at once, and nothing that needs zooming.",
          days,
        ),
      );
    }
  }

  for (const tap of input.repeatTaps) {
    if (tap.count < USAGE_MINIMUM_GROUP) continue;
    const phones = percent(tap.phoneCount, tap.count);
    found.push(
      make(
        `repeat-${tap.control}`,
        tap.count >= 30 ? "high" : "medium",
        `"${usageControls[tap.control]}" is pressed again and again`,
        `Pressed three or more times in a row, ${String(tap.count)} times on ${usageScreens[tap.screen]}; ${String(phones)}% on phones.`,
        "Show 'Working…' the moment it is pressed and ignore the second press. If it really is slow, find out why.",
        days,
      ),
    );
  }

  for (const error of input.errors) {
    if (error.count < USAGE_MINIMUM_GROUP) continue;
    const views = input.screenViews.get(error.screen) ?? 0;
    const share = views >= USAGE_MINIMUM_GROUP ? error.count / views : 0;
    found.push(
      make(
        `error-${error.screen}-${error.errorKind}`,
        share >= 0.1 ? "medium" : "low",
        `${usageScreens[error.screen]} keeps saying "${usageErrorKinds[error.errorKind].toLowerCase()}"`,
        views >= USAGE_MINIMUM_GROUP
          ? `${String(error.count)} times in ${String(days)} days, against ${String(views)} visits to the screen.`
          : `${String(error.count)} times in ${String(days)} days.`,
        ERROR_ADVICE[error.errorKind],
        days,
      ),
    );
  }

  for (const search of input.searches) {
    const total = search.found + search.empty;
    if (total < USAGE_MINIMUM_GROUP) continue;
    const rate = search.empty / total;
    if (rate < 0.15) continue;
    found.push(
      make(
        `search-${search.control}`,
        rate >= 0.3 ? "high" : "medium",
        `${usageSearches[search.control]} finds nothing ${String(percent(search.empty, total))}% of the time`,
        `${String(search.empty)} of ${String(total)} searches found nothing. What was typed is never recorded.`,
        "Check item names against what the team calls things, and add the other names to the most-searched items.",
        days,
      ),
    );
  }

  if (input.visits >= VISITS_BEFORE_JUDGING_QUIET) {
    for (const control of Object.keys(usageControls) as UsageControl[]) {
      const taps = input.controlTaps.get(control) ?? 0;
      if (taps >= USAGE_MINIMUM_GROUP) continue;
      found.push(
        make(
          `quiet-${control}`,
          "low",
          `"${usageControls[control]}" is hardly ever pressed`,
          `Fewer than ${String(USAGE_MINIMUM_GROUP)} presses in ${String(days)} days, across ${String(input.visits)} visits.`,
          "Probably fine for something rarely needed. If it should be common, it may be hard to find; if not, it may not be worth the space.",
          days,
        ),
      );
    }
  }

  return found.sort(
    (left, right) =>
      SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity] ||
      left.id.localeCompare(right.id),
  );
};

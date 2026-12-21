/**
 * What the app records about how it is used, and what the Maintainer's Usage
 * statistics tab shows back.
 *
 * Everything a row can say is chosen here, in lists, and nothing else is
 * accepted: no free text, no identifiers of stock or jobs, no person. That is
 * what lets the figures be anonymous counts rather than a record of a
 * colleague, which is the whole basis on which no consent is asked for (see
 * docs/legal/usage-statistics.md).
 */

/** The pages people can be on, by the route's shape, never by what is in the address bar. */
export const usageScreens = {
  "/dashboard": "Home",
  "/inventory": "Items",
  "/inventory/import": "Import items",
  "/inventory/:itemId": "An item",
  "/book-in": "Book in a delivery",
  "/stock-capture": "Add stock",
  "/assistant": "Assistant",
  "/stock": "Find stock",
  "/jobs": "Jobs",
  "/jobs/:jobId": "A job",
  "/stocktakes": "Counts",
  "/stocktakes/:stocktakeId": "A count",
  "/vans": "Vans",
  "/vans/:vanId": "A van",
  "/purchasing": "Buying",
  "/purchasing/orders/:orderId": "An order",
  "/purchasing/invoices/:invoiceId": "An invoice",
  "/purchasing/suppliers/:supplierId": "A supplier",
  "/reports": "Reports",
  "/reports/:reportId": "A report",
  "/requests": "Requests",
  "/activity": "History",
  "/team": "Team",
  "/team/:userId": "A person",
  "/billing": "Costs",
  "/profile": "Profile",
  "/locations": "Map",
} as const;

export type UsageScreen = keyof typeof usageScreens;

/**
 * Buttons that count their own presses. A control has to be named here and
 * tagged in the page (`data-track`) before it is counted, so adding one is a
 * visible decision in review.
 */
export const usageControls = {
  "job.take-to-site": "Take to site",
  "job.bring-back": "Bring back to the store",
  "job.finish": "I've finished this job",
  "job.dont-need-rest": "Don't need the rest",
  "items.add-stock": "Add stock",
  "item.move": "Move to another store",
  "item.fix-count": "Fix the count",
  "scan.open": "Scan",
  "assistant.open": "Ask",
  "home.needs-line": "A line on the Home list",
} as const;

export type UsageControl = keyof typeof usageControls;

/** Search boxes that report whether a search found anything. What was typed is never sent. */
export const usageSearches = {
  "items.search": "Search on the Items page",
  "find.search": "Search on Find stock",
  "global.search": "The search box at the top",
} as const;

export type UsageSearch = keyof typeof usageSearches;

/** Everyday jobs that start and end inside one screen or dialog, with how long each should take. */
export const usageTasks = {
  "take-to-site": { label: "Take stock to a job", targetSeconds: 45 },
  "bring-back": { label: "Bring stock back", targetSeconds: 45 },
  "finish-job": { label: "Finish a job", targetSeconds: 90 },
} as const;

export type UsageTask = keyof typeof usageTasks;

/** What kind of failure a screen showed, by the family of the answer, never its wording. */
export const usageErrorKinds = {
  refused: "A request was refused or incomplete",
  "not-found": "Something could not be found",
  conflict: "Somebody else changed it first",
  permission: "Not allowed",
  server: "The server had a problem",
  offline: "No signal",
} as const;

export type UsageErrorKind = keyof typeof usageErrorKinds;

export const usageEventKinds = [
  "view",
  "tap",
  "repeat_tap",
  "task_start",
  "task_done",
  "task_abandon",
  "error",
  "search_found",
  "search_empty",
] as const;

export type UsageEventKind = (typeof usageEventKinds)[number];

/** Never more than this in one request; the tracker sends smaller batches than it. */
export const USAGE_BATCH_LIMIT = 50;

/** One thing that happened. `screen` is always present; the rest depend on `kind`. */
export interface UsageEventInput {
  readonly kind: UsageEventKind;
  readonly screen: UsageScreen;
  readonly control?: UsageControl;
  readonly search?: UsageSearch;
  readonly task?: UsageTask;
  readonly durationMs?: number;
  readonly errorKind?: UsageErrorKind;
}

export interface UsageEventBatch {
  /** Random, held in memory, new each time the app is opened. It names no one. */
  readonly visit: string;
  readonly events: readonly UsageEventInput[];
}

export interface UsagePreference {
  /** What the person chose: false means nothing they do is counted. */
  readonly enabled: boolean;
  /** False when the installation switched counting off for everybody. */
  readonly available: boolean;
  /** True once they have dismissed the one-line notice, so it is shown once per person. */
  readonly noticeSeen: boolean;
}

export const usageStatisticsWindows = [7, 30, 90] as const;
export type UsageStatisticsWindow = (typeof usageStatisticsWindows)[number];

export const usageStatisticsAudiences = ["all", "Engineer", "Office"] as const;
export type UsageStatisticsAudience = (typeof usageStatisticsAudiences)[number];

/** No figure is shown for fewer events than this, so a number can never point at one colleague. */
export const USAGE_MINIMUM_GROUP = 10;

export type UsageSuggestionSeverity = "high" | "medium" | "low";

export interface UsageSuggestion {
  /** Stable, so a screen can keep its place when the figures change. */
  readonly id: string;
  readonly severity: UsageSuggestionSeverity;
  readonly title: string;
  /** The numbers behind it, in a sentence. */
  readonly seen: string;
  /** What to change, in plain English. */
  readonly suggestion: string;
  /** The same thing, written to be pasted to whoever builds the change. */
  readonly brief: string;
}

export interface UsageTaskRow {
  readonly task: UsageTask;
  readonly label: string;
  readonly started: number;
  readonly finished: number;
  readonly gaveUp: number;
  readonly medianSeconds: number | null;
  readonly phoneSeconds: number | null;
  readonly desktopSeconds: number | null;
  readonly targetSeconds: number;
}

export interface UsageStatisticsResponse {
  readonly days: UsageStatisticsWindow;
  readonly audience: UsageStatisticsAudience;
  /** False when nothing has been counted yet, or counting is switched off. */
  readonly available: boolean;
  readonly visits: number;
  readonly phonePercent: number | null;
  readonly tasksStarted: number;
  readonly tasksFinished: number;
  /** Share of started tasks that were left, null below the minimum group. */
  readonly gaveUpPercent: number | null;
  readonly previousGaveUpPercent: number | null;
  readonly slowestTask: { readonly label: string; readonly seconds: number } | null;
  readonly suggestions: readonly UsageSuggestion[];
  readonly tasks: readonly UsageTaskRow[];
}

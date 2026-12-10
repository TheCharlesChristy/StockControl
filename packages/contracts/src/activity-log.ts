/**
 * What the Admin-only Security, Audit trail and Usage tabs show, and the short
 * sign-in history each person sees of their own account.
 *
 * Nothing here carries a position, a raw browser string or anything somebody
 * typed into a form. "Device" is a short label such as "Chrome on Android".
 */

export type SecurityEventKind =
  "SignInSucceeded" | "SignInFailed" | "SignInLocked" | "PasswordChanged";

export type AuditAction =
  "Created" | "Changed" | "Removed" | "Exported" | "RoleChanged" | "AccountChanged";

export const activityLogWindows = [7, 30, 90] as const;
export type ActivityLogWindow = (typeof activityLogWindows)[number];

export interface SecurityEventRow {
  readonly id: string;
  readonly occurredAt: string;
  readonly kind: SecurityEventKind;
  /** Null when the name typed matched no account, which the screen shows as "unknown name". */
  readonly personName: string | null;
  readonly deviceLabel: string;
  readonly ipAddress: string;
  readonly newBrowser: boolean;
  readonly newNetwork: boolean;
  readonly unusualHour: boolean;
}

export type NeedsLookKind =
  "FailedStreak" | "NewBrowser" | "UnusualHour" | "AccountChange" | "Export";

/** A prompt to ask somebody a question, never a finding. */
export interface NeedsLookItem {
  readonly kind: NeedsLookKind;
  readonly occurredAt: string;
  readonly headline: string;
  readonly detail: string;
}

export interface SecurityOverviewResponse {
  readonly days: ActivityLogWindow;
  readonly failedSignIns: number;
  readonly failedPeople: number;
  readonly newBrowserOrNetwork: number;
  readonly lockedOut: number;
  readonly accountChanges: number;
  readonly needsLook: readonly NeedsLookItem[];
  readonly signIns: readonly SecurityEventRow[];
  /** True when more events matched than were returned. */
  readonly truncated: boolean;
}

export interface AuditEventRow {
  readonly id: string;
  readonly occurredAt: string;
  readonly actorName: string;
  readonly area: string;
  readonly action: AuditAction;
  readonly summary: string;
  readonly deviceLabel: string;
}

export interface AuditEventListResponse {
  readonly rows: readonly AuditEventRow[];
  readonly total: number;
  /** The areas that have anything in the window, for the filter. */
  readonly areas: readonly string[];
}

export type AuditEventQuery = Readonly<{
  readonly days?: ActivityLogWindow;
  readonly area?: string;
  readonly userId?: string;
  readonly limit?: number;
  readonly offset?: number;
}>;

export interface UsageDay {
  /** `YYYY-MM-DD`, UTC. */
  readonly day: string;
  readonly count: number;
}

export interface UsageFeature {
  readonly label: string;
  readonly count: number;
}

/** Whole-team totals. There is deliberately no per-person field anywhere in this type. */
export interface UsageResponse {
  readonly days: number;
  readonly perDay: readonly UsageDay[];
  readonly features: readonly UsageFeature[];
  /** Share of sign-ins from a phone, 0 to 100, or null when nobody signed in. */
  readonly phonePercent: number | null;
  /** Share of sign-in attempts that failed, 0 to 100, or null when there were none. */
  readonly failedSignInPercent: number | null;
}

export interface OwnSignInRow {
  readonly occurredAt: string;
  readonly deviceLabel: string;
  /** True when the sign-in came from the browser asking, so a person can spot one that is not theirs. */
  readonly thisDevice: boolean;
}

export interface OwnSignInsResponse {
  readonly rows: readonly OwnSignInRow[];
}

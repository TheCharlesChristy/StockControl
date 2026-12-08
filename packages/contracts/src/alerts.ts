/**
 * Alerts live inside the app only. Email and push would carry staff names and
 * stock details to a processor the privacy notice does not list.
 */
export const alertKinds = [
  "NewRequest",
  "LowStock",
  "VanBelowLevel",
  "JobFinished",
  "RequestDecided",
  "JobSentBack",
  "JobReopened",
  "StocktakeReady",
] as const;
export type AlertKind = (typeof alertKinds)[number];

export interface AlertView {
  readonly id: string;
  readonly kind: AlertKind;
  readonly title: string;
  readonly body: string;
  /** An in-app path such as `/requests`. Never an address outside the app. */
  readonly link: string;
  readonly createdAt: string;
  readonly readAt: string | null;
}

export interface AlertListResponse {
  readonly alerts: readonly AlertView[];
  readonly unreadCount: number;
}

export interface MarkAlertsReadRequest {
  /** Left out to mark everything read. */
  readonly ids?: readonly string[];
}

export interface AlertPreferenceView {
  readonly kind: AlertKind;
  readonly label: string;
  readonly description: string;
  readonly enabled: boolean;
}

export interface AlertPreferencesResponse {
  readonly preferences: readonly AlertPreferenceView[];
}

export interface SetAlertPreferencesRequest {
  readonly preferences: readonly { readonly kind: AlertKind; readonly enabled: boolean }[];
}

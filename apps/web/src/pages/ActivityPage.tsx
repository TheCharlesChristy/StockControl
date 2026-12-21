import type { ReactElement } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { canSeeActivityLog, canSeeChatGptActivity, canSeeUsageStatistics } from "../navigation";

export const ACTIVITY_PATH = "/activity";
export const CHATGPT_ACTIVITY_PATH = "/activity/chatgpt";
export const SECURITY_ACTIVITY_PATH = "/activity/security";
export const AUDIT_ACTIVITY_PATH = "/activity/audit";
export const USAGE_ACTIVITY_PATH = "/activity/usage";
export const USAGE_STATISTICS_PATH = "/activity/usage-statistics";

/**
 * The shared frame of the activity pages. Their tabs (History and ChatGPT
 * under Reports, Sign-ins and alerts, Who did what and Team use under Admin) are drawn by the
 * section strip above every page, so this only has to hold the page itself.
 */
export function ActivityPage(): ReactElement {
  return <Outlet />;
}

/** The ChatGPT tab for someone who may not have it lands on the movements instead. */
export function ChatGptActivityOnly({
  children,
}: {
  readonly children: ReactElement;
}): ReactElement | null {
  const { user, features } = useAuth();
  if (user === null) return null;
  return canSeeChatGptActivity(user, features) ? children : <Navigate to={ACTIVITY_PATH} replace />;
}

/** The Sign-ins and alerts, Who did what and Team use tabs for somebody who may not have them land on the movements. */
export function ActivityLogOnly({
  children,
}: {
  readonly children: ReactElement;
}): ReactElement | null {
  const { user } = useAuth();
  if (user === null) return null;
  return canSeeActivityLog(user) ? children : <Navigate to={ACTIVITY_PATH} replace />;
}

/** An old address, sent to its new home with its filters and anchor intact. */
export function RedirectKeepingQuery({ to }: { readonly to: string }): ReactElement {
  const { search, hash } = useLocation();
  return <Navigate to={`${to}${search}${hash}`} replace />;
}

/** The Usage statistics tab is the Maintainer's alone; anybody else lands on the movements. */
export function UsageStatisticsOnly({
  children,
}: {
  readonly children: ReactElement;
}): ReactElement | null {
  const { user } = useAuth();
  if (user === null) return null;
  return canSeeUsageStatistics(user) ? children : <Navigate to={ACTIVITY_PATH} replace />;
}

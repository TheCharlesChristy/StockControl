import { Box, Tab, Tabs } from "@mui/material";
import { useState, type ReactElement } from "react";
import { Link as RouterLink, Navigate, Outlet, useLocation, type Location } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { canSeeActivityLog, canSeeChatGptActivity } from "../navigation";

export const ACTIVITY_PATH = "/activity";
export const CHATGPT_ACTIVITY_PATH = "/activity/chatgpt";
export const SECURITY_ACTIVITY_PATH = "/activity/security";
export const AUDIT_ACTIVITY_PATH = "/activity/audit";
export const USAGE_ACTIVITY_PATH = "/activity/usage";

type ActivityTab = "movements" | "chatgpt" | "security" | "audit" | "usage";

const tabOf = (location: Location): ActivityTab => {
  if (location.pathname.startsWith(CHATGPT_ACTIVITY_PATH)) return "chatgpt";
  if (location.pathname.startsWith(SECURITY_ACTIVITY_PATH)) return "security";
  if (location.pathname.startsWith(AUDIT_ACTIVITY_PATH)) return "audit";
  if (location.pathname.startsWith(USAGE_ACTIVITY_PATH)) return "usage";
  return "movements";
};

/**
 * One page for what has happened: stock movements first, and ChatGPT activity
 * in a second tab for the few people who want it. Most people never use that
 * tab, so it is not a menu entry of its own.
 *
 * This layout stays mounted as the person switches tabs, which is what lets it
 * remember each tab's filters (they live in the URL) and put them back when
 * the person returns, instead of wiping one list's filters to look at the other.
 */
export function ActivityPage(): ReactElement | null {
  const { user, features } = useAuth();
  const location = useLocation();
  const [remembered, setRemembered] = useState<Record<ActivityTab, string>>({
    movements: "",
    chatgpt: "",
    security: "",
    audit: "",
    usage: "",
  });
  const current = tabOf(location);
  // Adjusting state while rendering is the supported way to keep a value in
  // step with the URL without an effect that renders twice.
  if (remembered[current] !== location.search) {
    setRemembered({ ...remembered, [current]: location.search });
  }

  if (user === null) return null;
  const showChatGpt = canSeeChatGptActivity(user, features);
  const showLog = canSeeActivityLog(user);

  return (
    <Box>
      {(showChatGpt || showLog) && (
        <Tabs
          value={current}
          aria-label="Kinds of activity"
          variant="scrollable"
          scrollButtons="auto"
          sx={{ mb: 2, borderBottom: 1, borderColor: "divider" }}
        >
          <Tab
            value="movements"
            label="Stock movements"
            component={RouterLink}
            to={`${ACTIVITY_PATH}${remembered.movements}`}
          />
          {showChatGpt && (
            <Tab
              value="chatgpt"
              label="ChatGPT"
              component={RouterLink}
              to={`${CHATGPT_ACTIVITY_PATH}${remembered.chatgpt}`}
            />
          )}
          {showLog && (
            <Tab
              value="security"
              label="Security"
              component={RouterLink}
              to={`${SECURITY_ACTIVITY_PATH}${remembered.security}`}
            />
          )}
          {showLog && (
            <Tab
              value="audit"
              label="Audit trail"
              component={RouterLink}
              to={`${AUDIT_ACTIVITY_PATH}${remembered.audit}`}
            />
          )}
          {showLog && (
            <Tab
              value="usage"
              label="Usage"
              component={RouterLink}
              to={`${USAGE_ACTIVITY_PATH}${remembered.usage}`}
            />
          )}
        </Tabs>
      )}
      <Outlet />
    </Box>
  );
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

/** The Security, Audit trail and Usage tabs for somebody who may not have them land on the movements. */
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

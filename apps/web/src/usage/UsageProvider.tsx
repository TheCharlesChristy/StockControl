import { Alert, Button, Snackbar } from "@mui/material";
import type { UsagePreference } from "@stockcontrol/contracts";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Link as RouterLink, useLocation } from "react-router-dom";

import { API_FAILURE_EVENT } from "../api/ApiClient";
import { useApi } from "../api/ApiContext";
import { useAuth } from "../auth/AuthContext";
import { PRIVACY_PATH } from "../app/paths";
import { controlOf, errorKindForStatus, screenForPath, usage } from "./tracker";

/**
 * What the Profile switch needs, and nothing the tracker does. `null` outside
 * the provider, which is every test of a single page: those get no counting
 * and no switch rather than a half-working one.
 */
export interface UsagePreferenceControl {
  readonly preference: UsagePreference;
  readonly setEnabled: (enabled: boolean) => Promise<void>;
}

const UsageContext = createContext<UsagePreferenceControl | null>(null);

export const useUsagePreference = (): UsagePreferenceControl | null => use(UsageContext);

/**
 * Switches the counter on for a signed-in person who has not opted out, feeds
 * it the screen they are on and the buttons they press, and tells them it is
 * happening. Everything sent is chosen from the lists in the contracts, so
 * this component cannot send what somebody typed even if it tried.
 */
export function UsageProvider({ children }: { readonly children: ReactNode }): ReactElement {
  const api = useApi();
  const { user } = useAuth();
  const location = useLocation();
  const userId = user?.id;
  const [preference, setPreference] = useState<UsagePreference | null>(null);
  const [noticeOpen, setNoticeOpen] = useState(false);

  useEffect(() => {
    if (userId === undefined) return undefined;
    const controller = new AbortController();

    api
      .getUsagePreference(controller.signal)
      .then((answer) => {
        setPreference(answer);
        if (answer.available && answer.enabled && !answer.noticeSeen) setNoticeOpen(true);
      })
      .catch(() => setPreference(null));

    return () => controller.abort();
  }, [api, userId]);

  const counting = preference !== null && preference.available && preference.enabled;

  useEffect(() => {
    if (!counting) {
      usage.configure(null, false);
      return undefined;
    }

    usage.configure((batch, keepalive) => api.recordUsage(batch, keepalive), true);

    const onClick = (event: MouseEvent): void => {
      const control = controlOf(event.target);
      if (control !== null) usage.tapped(control);
    };
    const onFailure = (event: Event): void => {
      const status = (event as CustomEvent<{ status: number }>).detail.status;
      usage.failed(errorKindForStatus(status));
    };
    const onHide = (): void => {
      if (document.visibilityState === "hidden") usage.flush(true);
    };

    document.addEventListener("click", onClick, true);
    window.addEventListener(API_FAILURE_EVENT, onFailure);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onHide);

    return () => {
      usage.flush(true);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(API_FAILURE_EVENT, onFailure);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onHide);
      usage.configure(null, false);
    };
  }, [api, counting]);

  const pathname = location.pathname;
  useEffect(() => {
    if (!counting) return;
    const screen = screenForPath(pathname);
    if (screen !== null) usage.viewed(screen);
  }, [counting, pathname]);

  const setEnabled = useCallback(
    async (enabled: boolean): Promise<void> => {
      /* An objection applies at once, so anything counted but not yet sent is thrown away first. */
      if (!enabled) usage.configure(null, false);
      const answer = await api.setUsagePreference({ enabled });
      setPreference(answer);
      setNoticeOpen(false);
    },
    [api],
  );

  const control = useMemo<UsagePreferenceControl | null>(
    () => (preference === null ? null : { preference, setEnabled }),
    [preference, setEnabled],
  );

  /* Remembered on the account, not in the browser, so the notice shows once per person on any device. */
  const closeNotice = (): void => {
    setNoticeOpen(false);
    void api.setUsagePreference({ noticeSeen: true }).catch(() => undefined);
  };

  const switchOff = (): void => {
    void setEnabled(false).catch(() => setNoticeOpen(false));
  };

  return (
    <UsageContext value={control}>
      {children}
      <Snackbar
        open={noticeOpen}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        // Under dialogs, not over them: a notice that sits on top of a dialog's
        // buttons blocks the very thing the person opened the dialog to do. Raised
        // clear of the page's own bottom row for the same reason: the map's drawing
        // tools, and the main button of a part or van on a phone.
        sx={{ mb: { xs: 18, md: 10 }, zIndex: (theme) => theme.zIndex.modal - 1 }}
      >
        <Alert
          severity="info"
          variant="filled"
          role="status"
          icon={false}
          sx={{
            maxWidth: 720,
            /* On a phone the buttons go under the words, which need the whole width. */
            flexWrap: { xs: "wrap", sm: "nowrap" },
            "& .MuiAlert-message": { flex: { xs: "1 1 100%", sm: 1 } },
            "& .MuiAlert-action": { alignItems: "center", gap: 0.5, whiteSpace: "nowrap", pt: 0 },
          }}
          action={
            <>
              <Button color="inherit" size="small" onClick={switchOff}>
                Switch off
              </Button>
              <Button color="inherit" size="small" onClick={closeNotice}>
                OK
              </Button>
            </>
          }
        >
          To make the app easier to use, it counts which screens and buttons are used, without your
          name.{" "}
          <RouterLink to={PRIVACY_PATH} style={{ color: "inherit" }} onClick={closeNotice}>
            More about this
          </RouterLink>
        </Alert>
      </Snackbar>
    </UsageContext>
  );
}

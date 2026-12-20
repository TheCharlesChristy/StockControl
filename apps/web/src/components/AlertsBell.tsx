import NotificationsNoneRounded from "@mui/icons-material/NotificationsNoneRounded";
import {
  Alert,
  Badge,
  Box,
  Button,
  CircularProgress,
  IconButton,
  List,
  ListItemButton,
  ListItemText,
  Popover,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import type { AlertListResponse, AlertView } from "@stockcontrol/contracts";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { useApi, useResource } from "../api/ApiContext";
import { asApiError } from "../api/as-api-error";
import { formatDateTime } from "./DataStates";

/** Nothing here is pushed, so the bell looks again about once a minute. */
const REFRESH_MS = 60_000;

/**
 * The bell in the header. It shows what the app has to say to this person and
 * where each thing is; it never carries anything outside the app, so there is
 * no email or phone notification behind it.
 */
export function AlertsBell(): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const location = useLocation();
  const [tick, setTick] = useState(0);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [latest, setLatest] = useState<AlertListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  /* Looking again on every page change is cheap and keeps the number honest. */
  const load = useCallback(
    (signal: AbortSignal) => {
      void tick;
      void location.key;

      return api.listAlerts(signal);
    },
    [api, tick, location.key],
  );
  const resource = useResource(load);
  const shown = latest ?? resource.data;

  useEffect(() => {
    const timer = window.setInterval(() => {
      setLatest(null);
      setTick((value) => value + 1);
    }, REFRESH_MS);

    return () => window.clearInterval(timer);
  }, []);

  const open = (alert: AlertView): void => {
    setAnchor(null);
    void navigate(alert.link);

    if (alert.readAt === null) {
      void api
        .markAlertsRead([alert.id])
        .then(setLatest)
        .catch(() => undefined);
    }
  };

  const markAllRead = (): void => {
    setError(null);

    void api
      .markAlertsRead()
      .then(setLatest)
      .catch((caught: unknown) => setError(asApiError(caught).message));
  };

  const unread = shown?.unreadCount ?? 0;

  return (
    <>
      <Tooltip title="Alerts">
        <IconButton
          aria-label={unread > 0 ? `Alerts, ${String(unread)} unread` : "Alerts"}
          onClick={(event) => setAnchor(event.currentTarget)}
          sx={{ width: 44, height: 44 }}
        >
          <Badge badgeContent={unread} color="error" max={99}>
            <NotificationsNoneRounded />
          </Badge>
        </IconButton>
      </Tooltip>
      <Popover
        open={anchor !== null}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          paper: { sx: { width: { xs: "calc(100vw - 24px)", sm: 400 }, maxHeight: "70vh" } },
        }}
      >
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          sx={{ px: 2, py: 1 }}
        >
          <Typography variant="h4" component="h2">
            Alerts
          </Typography>
          <Button size="small" onClick={markAllRead} disabled={unread === 0}>
            Mark all as read
          </Button>
        </Stack>
        {error !== null && (
          <Alert severity="error" role="alert" sx={{ mx: 2, mb: 1 }}>
            {error}
          </Alert>
        )}
        {shown === undefined && resource.status === "loading" && (
          <Box sx={{ p: 3, textAlign: "center" }}>
            <CircularProgress size={24} aria-label="Loading alerts" />
          </Box>
        )}
        {shown === undefined && resource.status === "error" && (
          <Alert severity="error" role="alert" sx={{ mx: 2, mb: 2 }}>
            Alerts could not be loaded.
          </Alert>
        )}
        {shown !== undefined && shown.alerts.length === 0 && (
          <Typography color="text.secondary" sx={{ px: 2, pb: 3 }}>
            Nothing to tell you right now.
          </Typography>
        )}
        {shown !== undefined && shown.alerts.length > 0 && (
          <List disablePadding aria-label="Your alerts">
            {shown.alerts.map((alert) => (
              <ListItemButton
                key={alert.id}
                onClick={() => open(alert)}
                sx={{
                  alignItems: "flex-start",
                  minHeight: 56,
                  borderTop: 1,
                  borderColor: "divider",
                  bgcolor: alert.readAt === null ? "action.hover" : undefined,
                }}
              >
                <ListItemText
                  primary={alert.title}
                  secondary={
                    <>
                      {alert.body}
                      <Typography component="span" variant="caption" display="block">
                        {formatDateTime(alert.createdAt)}
                      </Typography>
                    </>
                  }
                  slotProps={{
                    primary: { sx: { fontWeight: alert.readAt === null ? 700 : 400 } },
                  }}
                />
              </ListItemButton>
            ))}
          </List>
        )}
      </Popover>
    </>
  );
}

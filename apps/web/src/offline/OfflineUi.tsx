import CloudOffRounded from "@mui/icons-material/CloudOffRounded";
import SyncRounded from "@mui/icons-material/SyncRounded";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  List,
  ListItem,
  ListItemText,
  Snackbar,
  Stack,
  Switch,
  Typography,
} from "@mui/material";
import { useEffect, useRef, useState, type ReactElement } from "react";

import { formatDateTime } from "../components/DataStates";
import { useOffline } from "./OfflineContext";

const plural = (count: number, one: string, many: string): string =>
  `${String(count)} ${count === 1 ? one : many}`;

/** What is waiting, in words an engineer would use, with the reason for anything the server refused. */
export function WaitingDialog({ onClose }: { readonly onClose: () => void }): ReactElement {
  const offline = useOffline();
  const waiting = offline.queue.filter((command) => command.status === "waiting");

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Waiting to send</DialogTitle>
      <DialogContent dividers>
        {offline.queue.length === 0 ? (
          <Typography>Nothing is waiting. Everything you did has been sent.</Typography>
        ) : (
          <List disablePadding>
            {offline.queue.map((command) => (
              <ListItem
                key={command.id}
                disableGutters
                secondaryAction={
                  command.status === "needs-attention" ? (
                    <Button
                      color="inherit"
                      onClick={() => void offline.discard(command.id)}
                      aria-label={`Remove ${command.summary}`}
                    >
                      Remove
                    </Button>
                  ) : undefined
                }
              >
                <ListItemText
                  primary={command.summary}
                  secondary={
                    command.status === "needs-attention" ? (
                      <>
                        Done {formatDateTime(command.performedAt)}. Not sent: {command.problem} Tell
                        the office, then remove this.
                      </>
                    ) : (
                      `Done ${formatDateTime(command.performedAt)}. Waiting for signal.`
                    )
                  }
                  slotProps={{
                    secondary: {
                      color: command.status === "needs-attention" ? "error" : "text.secondary",
                    },
                  }}
                />
              </ListItem>
            ))}
          </List>
        )}
      </DialogContent>
      <DialogActions>
        {waiting.length > 0 && offline.online && (
          <Button onClick={() => void offline.flush()} disabled={offline.sending}>
            {offline.sending ? "Sending…" : "Send now"}
          </Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * The strip across the top that says where things stand: out of signal, what is
 * waiting, what needs attention. It says nothing when all is well.
 */
export function OfflineStatusBar(): ReactElement | null {
  const offline = useOffline();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const saved = useRef(0);
  const sent = useRef(0);

  const waiting = offline.queue.filter((command) => command.status === "waiting").length;
  const stuck = offline.queue.filter((command) => command.status === "needs-attention").length;

  useEffect(() => {
    /* Counted when something is saved, not when the list is read back at startup. */
    if (offline.savedCount > saved.current) {
      setNotice("Saved on this phone. It will be sent when you have signal.");
    }
    saved.current = offline.savedCount;
  }, [offline.savedCount]);

  useEffect(() => {
    if (offline.sentCount > sent.current) {
      setNotice(
        `${plural(offline.sentCount - sent.current, "saved action was", "saved actions were")} sent.`,
      );
    }
    sent.current = offline.sentCount;
  }, [offline.sentCount]);

  if (!offline.available) return null;

  const showBar = !offline.online || offline.queue.length > 0;

  return (
    <>
      {showBar && (
        <Alert
          severity={stuck > 0 ? "error" : offline.online ? "info" : "warning"}
          icon={offline.online ? <SyncRounded /> : <CloudOffRounded />}
          role="status"
          sx={{ borderRadius: 1, mb: 2 }}
          action={
            offline.queue.length > 0 ? (
              <Button color="inherit" size="small" onClick={() => setOpen(true)}>
                View list
              </Button>
            ) : undefined
          }
        >
          {!offline.online && (
            <>
              No signal.{" "}
              {offline.enabled
                ? `Bookings are saved on this phone and sent when you are back online.${offline.savedAt === null ? "" : ` What you see was saved ${formatDateTime(offline.savedAt)}.`}`
                : "Switch on offline mode in your profile to keep working."}
            </>
          )}
          {offline.online &&
            stuck > 0 &&
            `${plural(stuck, "action was", "actions were")} not accepted. Open the list to see why.`}
          {offline.online &&
            stuck === 0 &&
            waiting > 0 &&
            (offline.sending
              ? `Sending ${plural(waiting, "saved action", "saved actions")}…`
              : `${plural(waiting, "action is", "actions are")} waiting to send.`)}
          {!offline.online &&
            waiting > 0 &&
            ` ${plural(waiting, "action is", "actions are")} waiting.`}
        </Alert>
      )}
      {open && <WaitingDialog onClose={() => setOpen(false)} />}
      <Snackbar
        open={notice !== null}
        autoHideDuration={4_000}
        onClose={() => setNotice(null)}
        message={notice ?? ""}
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
      />
    </>
  );
}

/**
 * Put to an engineer when they lose signal and have not yet chosen. It comes
 * once in an offline spell, however often the signal flickers.
 */
export function OfflinePrompt(): ReactElement | null {
  const offline = useOffline();

  if (!offline.available || !offline.promptOpen) return null;

  return (
    <Dialog open onClose={offline.dismissPrompt} aria-labelledby="offline-prompt-title">
      <DialogTitle id="offline-prompt-title">You have lost signal</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          <Typography>
            Turn on offline mode and anything you book out, collect, put back or finish is saved on
            this phone and sent when you are back online.
          </Typography>
          <Typography variant="body2" color="text.secondary">
            It only works for jobs and stock this phone has already seen, so turning it on now saves
            nothing new. Turn it on in your profile while you have signal and it keeps your jobs and
            stock ready for next time. You can switch it off there whenever you like.
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={offline.dismissPrompt}>Not now</Button>
        <Button variant="contained" onClick={() => void offline.setEnabled(true)}>
          Turn on offline mode
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** The switch in the profile. It belongs to this phone, not to the account. */
export function OfflineSettings(): ReactElement | null {
  const offline = useOffline();
  const [busy, setBusy] = useState(false);

  if (!offline.available) return null;

  const change = (enabled: boolean): void => {
    setBusy(true);
    void offline.setEnabled(enabled).finally(() => setBusy(false));
  };

  return (
    <Stack spacing={1} alignItems="flex-start">
      <Typography variant="body2" color="text.secondary">
        Keep working in a basement, a loft or a van with no signal. Your jobs and the stock you use
        are saved on this phone, and anything you book out, collect, put back or finish waits here
        and is sent when you are back online. This is a setting for this phone only.
      </Typography>
      <FormControlLabel
        control={
          <Switch
            checked={offline.enabled}
            disabled={busy}
            onChange={(event) => change(event.target.checked)}
          />
        }
        label="Work offline on this phone"
      />
      {offline.enabled && (
        <Typography variant="body2" color="text.secondary">
          {offline.savedAt === null
            ? "Saving your jobs and stock for offline use…"
            : `Jobs and stock last saved ${formatDateTime(offline.savedAt)}.`}
        </Typography>
      )}
      <Typography variant="body2" color="text.secondary">
        Turning it off removes everything it saved on this phone, including anything not yet sent.
      </Typography>
    </Stack>
  );
}

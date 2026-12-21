import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import {
  jobEventNoteMaxLength,
  type JobDetailView,
  type LocationBalanceView,
} from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";

import type { ApiError } from "../../api/ApiClient";
import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { ErrorState, formatQuantity, LoadingRows } from "../../components/DataStates";
import { decimalInputSlotProps } from "../../components/decimal-input";
import { useUsageTask } from "../../usage/useUsageTask";

interface Destination {
  readonly id: string;
  readonly label: string;
}

/**
 * Where parts can go back to: any store, and the vans this person may use. The
 * server answers the van list with exactly those, so nothing here has to know
 * who drives what.
 */
function useDestinations(): {
  readonly status: "loading" | "error" | "ready";
  readonly destinations: readonly Destination[];
  readonly error: ApiError | undefined;
  readonly reload: () => void;
} {
  const api = useApi();
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [locations, vans] = await Promise.all([
        api.listLocations(signal),
        api.listVans(signal),
      ]);

      return [
        ...vans
          .filter((van) => van.isActive)
          .map((van) => ({ id: van.id, label: `${van.name} (van)` })),
        ...locations.locations
          .filter((location) => location.kind === "Store" && location.isActive)
          .map((location) => ({ id: location.id, label: `${location.code} · ${location.path}` })),
      ];
    },
    [api],
  );
  const resource = useResource(load);

  return {
    status:
      resource.status === "ready" ? "ready" : resource.status === "error" ? "error" : "loading",
    destinations: resource.data ?? [],
    error: resource.error,
    reload: resource.reload,
  };
}

function DestinationField({
  value,
  onChange,
  destinations,
}: {
  readonly value: string;
  readonly onChange: (id: string) => void;
  readonly destinations: readonly Destination[];
}): ReactElement {
  return (
    <TextField
      select
      label="Put it back into"
      value={value || (destinations[0]?.id ?? "")}
      onChange={(event) => onChange(event.target.value)}
      fullWidth
    >
      {destinations.map((destination) => (
        <MenuItem key={destination.id} value={destination.id}>
          {destination.label}
        </MenuItem>
      ))}
    </TextField>
  );
}

interface PutBackDialogProps {
  readonly job: JobDetailView;
  readonly balance: LocationBalanceView;
  readonly onClose: () => void;
  readonly onDone: () => void;
}

/** Sends some of what is on site back to a store or a van, as an ordinary transfer. */
export function PutBackDialog({ job, balance, onClose, onDone }: PutBackDialogProps): ReactElement {
  const api = useApi();
  const places = useDestinations();
  const [quantity, setQuantity] = useState(balance.quantity.replace(/\.?0+$/u, ""));
  const [destinationId, setDestinationId] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);
  const chosen = destinationId || (places.destinations[0]?.id ?? "");
  const taskDone = useUsageTask("bring-back");

  const save = (): void => {
    if (balance.itemId === undefined) return;

    setSaving(true);
    setError(null);

    void api
      .putBack(
        job.id,
        { itemId: balance.itemId, quantity, destinationLocationId: chosen },
        `Brought back ${formatQuantity(quantity)} from ${job.name}`,
      )
      .then(() => {
        taskDone();
        onDone();
      })
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setSaving(false));
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Bring back from {job.name}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography>
            {balance.locationName} · {formatQuantity(balance.quantity)} on site
          </Typography>
          {error !== null && (
            <Alert severity="error" role="alert">
              {error.message}
            </Alert>
          )}
          {places.status === "loading" && <LoadingRows rows={2} label="Loading places" />}
          {places.status === "error" && places.error !== undefined && (
            <ErrorState error={places.error} onRetry={places.reload} />
          )}
          {places.status === "ready" && (
            <>
              <TextField
                label="How many"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value.replace(",", "."))}
                slotProps={decimalInputSlotProps}
                fullWidth
              />
              <DestinationField
                value={destinationId}
                onChange={setDestinationId}
                destinations={places.destinations}
              />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={save}
          disabled={saving || places.status !== "ready" || chosen === "" || Number(quantity) <= 0}
        >
          {saving ? "Bringing back…" : "Bring back"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

interface FinishJobDialogProps {
  readonly job: JobDetailView;
  readonly onClose: () => void;
  readonly onDone: () => void;
}

type Answer = { used: string; putBack: string };

/**
 * Two short steps, so the part that matters is not buried: say what happened
 * to each part on site, then read it back before saying the job is done. The
 * office closes the job afterwards.
 */
export function FinishJobDialog({ job, onClose, onDone }: FinishJobDialogProps): ReactElement {
  const api = useApi();
  const places = useDestinations();
  const parts = job.jobSiteStock.filter((balance) => balance.itemId !== undefined);
  const [answers, setAnswers] = useState<Readonly<Record<string, Answer>>>({});
  const [destinationId, setDestinationId] = useState("");
  const [step, setStep] = useState<"choose" | "check">("choose");
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);
  const chosen = destinationId || (places.destinations[0]?.id ?? "");
  const taskDone = useUsageTask("finish-job");

  const answerFor = (balance: LocationBalanceView): Answer =>
    answers[balance.itemId ?? ""] ?? { used: "0", putBack: "0" };
  const setAnswer = (balance: LocationBalanceView, patch: Partial<Answer>): void =>
    setAnswers((current) => ({
      ...current,
      [balance.itemId ?? ""]: { ...answerFor(balance), ...patch },
    }));

  const leftOf = (balance: LocationBalanceView): number =>
    Number(balance.quantity) - Number(answerFor(balance).used) - Number(answerFor(balance).putBack);
  const invalid = parts.some((balance) => {
    const answer = answerFor(balance);

    return (
      !(Number(answer.used) >= 0) || !(Number(answer.putBack) >= 0) || leftOf(balance) < -0.0005
    );
  });
  const anythingPutBack = parts.some((balance) => Number(answerFor(balance).putBack) > 0);
  const nowhereToPut = anythingPutBack && chosen === "";

  const finish = (): void => {
    setSaving(true);
    setError(null);

    void api
      .finishJob(
        job.id,
        {
          ...(anythingPutBack ? { destinationLocationId: chosen } : {}),
          lines: parts.map((balance) => ({
            itemId: balance.itemId ?? "",
            used: answerFor(balance).used || "0",
            putBack: answerFor(balance).putBack || "0",
          })),
        },
        `Finish ${job.name}`,
      )
      .then(() => {
        taskDone();
        onDone();
      })
      .catch((caught: unknown) => {
        setError(asApiError(caught));
        setStep("choose");
      })
      .finally(() => setSaving(false));
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>
        {step === "choose" ? `Finish ${job.name}` : "Check before you finish"}
      </DialogTitle>
      <DialogContent dividers>
        {error !== null && (
          <Alert severity="error" role="alert" sx={{ mb: 2 }}>
            {error.message}
          </Alert>
        )}
        {step === "choose" && (
          <Stack spacing={2}>
            {parts.length === 0 ? (
              <Typography>
                There is no stock on this site, so there is nothing to sort out.
              </Typography>
            ) : (
              <Typography color="text.secondary">
                For each part on site, say how many were used and how many are going back. Anything
                else is left on site.
              </Typography>
            )}
            {parts.map((balance) => (
              <Stack key={balance.itemId} spacing={1}>
                <Typography fontWeight={700}>{balance.locationName}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {formatQuantity(balance.quantity)} on site
                </Typography>
                <Stack direction="row" spacing={1.5}>
                  <TextField
                    label="Used"
                    value={answerFor(balance).used}
                    onChange={(event) =>
                      setAnswer(balance, { used: event.target.value.replace(",", ".") })
                    }
                    slotProps={{
                      ...decimalInputSlotProps,
                      htmlInput: {
                        ...decimalInputSlotProps.htmlInput,
                        "aria-label": `Used of ${balance.locationName}`,
                      },
                    }}
                    fullWidth
                  />
                  <TextField
                    label="Bring back"
                    value={answerFor(balance).putBack}
                    onChange={(event) =>
                      setAnswer(balance, { putBack: event.target.value.replace(",", ".") })
                    }
                    slotProps={{
                      ...decimalInputSlotProps,
                      htmlInput: {
                        ...decimalInputSlotProps.htmlInput,
                        "aria-label": `Bring back of ${balance.locationName}`,
                      },
                    }}
                    fullWidth
                  />
                </Stack>
                <Typography
                  variant="body2"
                  color={leftOf(balance) < -0.0005 ? "error" : "text.secondary"}
                >
                  {leftOf(balance) < -0.0005
                    ? "That is more than is on site."
                    : `${formatQuantity(String(Math.round(leftOf(balance) * 1000) / 1000))} left on site`}
                </Typography>
              </Stack>
            ))}
            {anythingPutBack && places.status === "ready" && (
              <DestinationField
                value={destinationId}
                onChange={setDestinationId}
                destinations={places.destinations}
              />
            )}
            {anythingPutBack && places.status === "loading" && (
              <LoadingRows rows={1} label="Loading places" />
            )}
          </Stack>
        )}
        {step === "check" && (
          <Stack spacing={1.5}>
            {parts.map((balance) => (
              <Typography key={balance.itemId}>
                <strong>{balance.locationName}</strong>: {formatQuantity(answerFor(balance).used)}{" "}
                used, {formatQuantity(answerFor(balance).putBack)} brought back,{" "}
                {formatQuantity(String(Math.round(leftOf(balance) * 1000) / 1000))} left on site
              </Typography>
            ))}
            {parts.length === 0 && <Typography>No stock on site.</Typography>}
            <Typography color="text.secondary">
              The office will check this and close the job. Used parts leave stock, and parts
              brought back return to the place you chose. This cannot be undone from here.
            </Typography>
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={step === "check" ? () => setStep("choose") : onClose} disabled={saving}>
          {step === "check" ? "Back" : "Cancel"}
        </Button>
        {step === "choose" ? (
          <Button
            variant="contained"
            onClick={() => setStep("check")}
            disabled={invalid || nowhereToPut || (anythingPutBack && places.status !== "ready")}
          >
            Next
          </Button>
        ) : (
          <Button variant="contained" onClick={finish} disabled={saving}>
            {saving ? "Saving…" : "Finish job"}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

interface JobReasonDialogProps {
  readonly title: string;
  readonly intro: string;
  readonly confirmLabel: string;
  readonly busyLabel: string;
  readonly send: (reason: string) => Promise<unknown>;
  readonly onClose: () => void;
  readonly onDone: () => void;
}

/**
 * Sending a finish back and reopening a job both ask for a written reason, as
 * releasing a reservation does: the reason is what the engineer is told and
 * what the next person reads in the job's history.
 */
export function JobReasonDialog({
  title,
  intro,
  confirmLabel,
  busyLabel,
  send,
  onClose,
  onDone,
}: JobReasonDialogProps): ReactElement {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);

  const save = (): void => {
    setSaving(true);
    setError(null);

    void send(reason.trim())
      .then(onDone)
      .catch((caught: unknown) => {
        setError(asApiError(caught));
        setSaving(false);
      });
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{title}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography>{intro}</Typography>
          {error !== null && (
            <Alert severity="error" role="alert">
              {error.message}
            </Alert>
          )}
          <TextField
            label="Reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            multiline
            minRows={2}
            required
            fullWidth
            slotProps={{ htmlInput: { maxLength: jobEventNoteMaxLength } }}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} disabled={saving || reason.trim() === ""}>
          {saving ? busyLabel : confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

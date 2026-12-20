import AddRounded from "@mui/icons-material/AddRounded";
import CheckCircleRounded from "@mui/icons-material/CheckCircleRounded";
import CloudOffRounded from "@mui/icons-material/CloudOffRounded";
import RemoveRounded from "@mui/icons-material/RemoveRounded";
import {
  Alert,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { BookOutResponse, ItemDetailView, JobSummaryView } from "@stockcontrol/contracts";
import { undoWindowSeconds } from "@stockcontrol/contracts";
import { useCallback, useEffect, useState, type ReactElement } from "react";

import { ApiError, isQueued } from "../../api/ApiClient";
import { useApi, useResource } from "../../api/ApiContext";
import { useAuth } from "../../auth/AuthContext";
import { formatQuantity } from "../../components/DataStates";
import { ItemAvatar } from "../../components/ItemAvatar";
import { StockLevelChip } from "../../components/StockLevelChip";
import { decimalInputSlotProps } from "../../components/decimal-input";
import { JobFinder } from "./JobFinder";

/** How many jobs get their own chip. The rest are one tap further, in a list. */
const JOB_CHIPS = 3;
const NO_JOB = "none";

/*
 * Remembered for the rest of this visit and no longer. The cookie policy
 * promises nothing is kept on the device beyond what it lists, so there is
 * deliberately no storage here: a reload forgets, which is the right amount of
 * memory for "the job I have been working on this hour".
 *
 * It belongs to whoever was signed in. Signing out does not reload the page, so
 * on a phone passed between people the next person would otherwise find the last
 * person's job already chosen, one tap from booking stock to it. Asking for it
 * as anybody else empties it first.
 */
const memory: {
  owner: string | null;
  lastJob: JobSummaryView | null;
  recentItems: readonly { readonly id: string; readonly name: string }[];
} = { owner: null, lastJob: null, recentItems: [] };

function memoryOf(userId: string | undefined): typeof memory {
  /* Nobody known yet, as while the session loads: show nothing and keep what is held. */
  if (userId === undefined) return { owner: null, lastJob: null, recentItems: [] };

  if (memory.owner !== userId) {
    memory.owner = userId;
    memory.lastJob = null;
    memory.recentItems = [];
  }

  return memory;
}

export function rememberRecentItem(
  userId: string | undefined,
  item: { readonly id: string; readonly name: string },
): void {
  const mine = memoryOf(userId);

  mine.recentItems = [
    { id: item.id, name: item.name },
    ...mine.recentItems.filter((entry) => entry.id !== item.id),
  ].slice(0, 5);
}

/** For tests, which share the module between cases. */
export function forgetRecentItems(): void {
  memory.owner = null;
  memory.lastJob = null;
  memory.recentItems = [];
}

/**
 * The seconds left to undo, counted from when the answer arrived rather than
 * from the server's clock, so a phone with the wrong time still gets the
 * window it was promised. The server enforces its own limit regardless; this
 * only decides whether the button is worth showing.
 */
function useSecondsLeft(startedAt: number): number {
  const [now, setNow] = useState(startedAt);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);

    return () => window.clearInterval(timer);
  }, []);

  return Math.max(0, Math.ceil((startedAt + undoWindowSeconds * 1_000 - now) / 1_000));
}

function UndoButton({
  startedAt,
  busy,
  onUndo,
}: {
  readonly startedAt: number;
  readonly busy: boolean;
  readonly onUndo: () => void;
}): ReactElement | null {
  const secondsLeft = useSecondsLeft(startedAt);

  if (secondsLeft === 0) return null;

  return (
    <Button
      color="warning"
      variant="outlined"
      onClick={onUndo}
      disabled={busy}
      sx={{ minHeight: 48 }}
    >
      {busy ? "Undoing…" : `Undo (${String(secondsLeft)}s)`}
    </Button>
  );
}

const roundQuantity = (value: number): string => String(Math.round(value * 1000) / 1000);

interface BookOutPanelProps {
  readonly item: ItemDetailView;
  readonly onOpenItem: () => void;
  readonly onScanNext: () => void;
  readonly onPickRecent: (itemId: string) => void;
}

/**
 * What a scan leads to: the item, how many, which job, one button. It books
 * the stock the same way the item page does, by reserving what is not already
 * reserved and collecting it from a store onto the job's site, so permissions,
 * availability and the ledger are the existing ones.
 */
export function BookOutPanel({
  item,
  onOpenItem,
  onScanNext,
  onPickRecent,
}: BookOutPanelProps): ReactElement {
  const api = useApi();
  const { user } = useAuth();
  const { lastJob, recentItems } = memoryOf(user?.id);

  /*
   * Stock can come off a shelf or out of a van the person is allowed to use.
   * The server answers `/vans` with exactly those (an engineer's own, the
   * office's all), so a van is offered here only if it is theirs to draw from.
   */
  const loadVans = useCallback((signal: AbortSignal) => api.listVans(signal), [api]);
  const vansResource = useResource(loadVans);
  const usableVanIds = new Set((vansResource.data ?? []).map((van) => van.id));
  const stores = item.balances
    .filter(
      (balance) =>
        (balance.kind === "Store" ||
          (balance.kind === "Van" && usableVanIds.has(balance.locationId))) &&
        Number(balance.quantity) > 0,
    )
    /* An engineer works out of their van, so it is the first thing offered. */
    .sort(
      (left, right) =>
        Number(right.kind === "Van") - Number(left.kind === "Van") ||
        Number(right.quantity) - Number(left.quantity),
    );
  /* Empty until the person chooses, so the default can improve once their vans have loaded. */
  const [sourceId, setSourceId] = useState("");
  const source = stores.find((store) => store.locationId === sourceId) ?? stores[0];
  const available = Number(source?.quantity ?? 0);

  const [quantity, setQuantity] = useState("1");
  const [choice, setChoice] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  /* A job found by searching stays a button for the rest of this sheet, so the choice stays visible. */
  const [picked, setPicked] = useState<JobSummaryView | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [booked, setBooked] = useState<{
    readonly quantity: string;
    readonly jobName: string | null;
    readonly stillHeld: string;
    readonly undoIds: readonly string[];
    readonly bookedAt: number;
    readonly undone: boolean;
    /** Saved on this phone to send later, so nothing has happened to the stock yet. */
    readonly queued: boolean;
  } | null>(null);

  const userId = user?.id;
  /* Only this person's own jobs, a few: everything else is a search away, so 100 open jobs cost nothing here. */
  const loadMine = useCallback(
    (signal: AbortSignal) =>
      userId === undefined
        ? Promise.resolve(undefined)
        : api.listJobs({ status: "Open", assignedTo: userId, limit: JOB_CHIPS + 1 }, signal),
    [api, userId],
  );
  const jobsResource = useResource(loadMine);
  const mine = jobsResource.data?.jobs ?? [];

  /*
   * The job to start on: the one just booked to, else the only one this person
   * is on, else nothing, so that booking to the wrong job needs a tap and not
   * booking to no job at all needs a decision.
   */
  const preferred = lastJob?.id ?? (mine.length === 1 ? mine[0]?.id : undefined);
  const selected = choice ?? preferred ?? null;
  const chipJobs = [
    ...new Map(
      [...mine.slice(0, JOB_CHIPS), lastJob, picked]
        .filter((job): job is JobSummaryView => job !== null)
        .map((job) => [job.id, job] as const),
    ).values(),
  ];
  const selectedJob = chipJobs.find((job) => job.id === selected);
  const quantityNumber = Number(quantity);
  const quantityValid = Number.isFinite(quantityNumber) && quantityNumber > 0;

  const book = (): void => {
    if (source === undefined || selected === null) return;

    setSaving(true);
    setError(null);

    const run =
      selected === NO_JOB
        ? api.issue({ itemId: item.id, locationId: source.locationId, quantity })
        : api.bookOut(
            selected,
            { itemId: item.id, sourceLocationId: source.locationId, quantity },
            `Book ${formatQuantity(quantity)} × ${item.name} to ${selectedJob?.name ?? "a job"}`,
          );

    void run
      .then((result) => {
        if (selectedJob !== undefined) memoryOf(user?.id).lastJob = selectedJob;
        if (isQueued(result)) {
          setBooked({
            quantity,
            jobName: selectedJob?.name ?? null,
            stillHeld: "0",
            undoIds: [],
            bookedAt: Date.now(),
            undone: false,
            queued: true,
          });

          return;
        }
        setBooked({
          quantity,
          jobName: selectedJob?.name ?? null,
          stillHeld:
            result.item.balances.find((balance) => balance.locationId === source.locationId)
              ?.quantity ?? "0",
          undoIds: (result as Partial<BookOutResponse>).undoTransactionIds ?? [
            result.transactionId,
          ],
          bookedAt: Date.now(),
          undone: false,
          queued: false,
        });
      })
      .catch((caught: unknown) => {
        setError(
          caught instanceof ApiError ? caught.message : "Could not reach StockControl. Try again.",
        );
      })
      .finally(() => setSaving(false));
  };

  const undo = (): void => {
    if (booked === null) return;

    setSaving(true);
    setError(null);

    void api
      .undoBookOut(booked.undoIds)
      .then(() => setBooked({ ...booked, undone: true }))
      .catch((caught: unknown) => {
        setError(
          caught instanceof ApiError ? caught.message : "Could not reach StockControl. Try again.",
        );
      })
      .finally(() => setSaving(false));
  };

  if (booked !== null && booked.undone) {
    return (
      <Stack spacing={1.5} alignItems="center" role="status" sx={{ textAlign: "center" }}>
        <CheckCircleRounded color="success" sx={{ fontSize: 40 }} />
        <Typography variant="h3" component="p">
          Taken back
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {formatQuantity(booked.quantity)} {item.name} went back to{" "}
          {source?.locationName ?? "where it came from"}. Nothing is booked.
        </Typography>
        <Button variant="contained" onClick={onScanNext} sx={{ width: "100%", minHeight: 48 }}>
          Scan next
        </Button>
      </Stack>
    );
  }

  if (booked !== null && booked.queued) {
    return (
      <Stack spacing={1.5} alignItems="center" role="status" sx={{ textAlign: "center" }}>
        <CloudOffRounded color="warning" sx={{ fontSize: 40 }} />
        <Typography variant="h3" component="p">
          Saved on this phone
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {formatQuantity(booked.quantity)} × {item.name} for {booked.jobName ?? "the job"} will be
          booked as soon as you have signal. You can keep working.
        </Typography>
        <Button variant="contained" onClick={onScanNext} sx={{ width: "100%", minHeight: 48 }}>
          Scan next
        </Button>
      </Stack>
    );
  }

  if (booked !== null) {
    return (
      <Stack spacing={1.5} alignItems="center" role="status" sx={{ textAlign: "center" }}>
        <CheckCircleRounded color="success" sx={{ fontSize: 40 }} />
        <Typography variant="h3" component="p">
          {formatQuantity(booked.quantity)} {item.name}{" "}
          {booked.jobName === null ? "taken" : `booked to ${booked.jobName}`}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {source?.locationName ?? "The store"} now holds {formatQuantity(booked.stillHeld)}{" "}
          {item.unit}
        </Typography>
        {error !== null && (
          <Alert severity="error" role="alert" sx={{ width: "100%" }}>
            {error}
          </Alert>
        )}
        <UndoButton startedAt={booked.bookedAt} busy={saving} onUndo={undo} />
        <Stack direction="row" spacing={1} sx={{ width: "100%" }}>
          <Button variant="outlined" onClick={onOpenItem} sx={{ flex: 1, minHeight: 48 }}>
            Open item page
          </Button>
          <Button variant="contained" onClick={onScanNext} sx={{ flex: 1, minHeight: 48 }}>
            Scan next
          </Button>
        </Stack>
      </Stack>
    );
  }

  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <ItemAvatar name={item.name} photoUrl={item.coverPhotoUrl} size={40} />
        <Stack sx={{ minWidth: 0, flex: 1 }}>
          <Typography fontWeight={700} noWrap>
            {item.name}
          </Typography>
          <Typography variant="body2" color="text.secondary" noWrap>
            {item.reference}
            {source === undefined
              ? ""
              : ` · ${formatQuantity(source.quantity)} ${item.unit} in ${source.locationName}`}
          </Typography>
        </Stack>
        <StockLevelChip item={item} />
      </Stack>

      {error !== null && (
        <Alert severity="error" role="alert">
          {error}
        </Alert>
      )}

      {source === undefined ? (
        <Alert severity="info">
          None of this is in a store right now, so there is nothing to book out. The item page has
          its history and lets you request more.
        </Alert>
      ) : (
        <>
          <Stack spacing={0.5}>
            <Typography variant="body2" color="text.secondary">
              Use on
            </Typography>
            {jobsResource.status === "loading" ? (
              <Stack direction="row" spacing={1} alignItems="center">
                <CircularProgress size={16} />
                <Typography variant="body2">Finding your jobs…</Typography>
              </Stack>
            ) : (
              <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
                {chipJobs.map((job) => (
                  <Chip
                    key={job.id}
                    label={job.name}
                    color={selected === job.id ? "primary" : "default"}
                    onClick={() => setChoice(job.id)}
                    sx={{ minHeight: 36 }}
                  />
                ))}
                <Chip
                  label="Find another job"
                  variant="outlined"
                  onClick={() => setFinding(true)}
                  sx={{ minHeight: 36 }}
                />
                <Chip
                  label="No job"
                  color={selected === NO_JOB ? "primary" : "default"}
                  onClick={() => setChoice(NO_JOB)}
                  sx={{ minHeight: 36 }}
                />
              </Stack>
            )}
            {finding && (
              <JobFinder
                onPick={(job) => {
                  setPicked(job);
                  setChoice(job.id);
                  setFinding(false);
                }}
                onCancel={() => setFinding(false)}
              />
            )}
            {jobsResource.status === "error" && (
              <Typography variant="body2" color="error">
                Your jobs could not be loaded. You can still take stock without a job.
              </Typography>
            )}
          </Stack>

          <Stack direction="row" spacing={2} alignItems="center" justifyContent="center">
            <IconButton
              aria-label="One fewer"
              onClick={() => setQuantity(roundQuantity(Math.max(1, quantityNumber - 1)))}
              disabled={!quantityValid || quantityNumber <= 1}
              sx={{ border: 1, borderColor: "divider", width: 48, height: 48 }}
            >
              <RemoveRounded />
            </IconButton>
            <TextField
              value={quantity}
              onChange={(event) => setQuantity(event.target.value.replace(",", "."))}
              slotProps={{
                ...decimalInputSlotProps,
                htmlInput: {
                  ...decimalInputSlotProps.htmlInput,
                  "aria-label": `Quantity in ${item.unit}`,
                  style: { textAlign: "center", fontSize: 28, width: 96 },
                },
              }}
              variant="standard"
            />
            <IconButton
              aria-label="One more"
              onClick={() => setQuantity(roundQuantity(Math.min(available, quantityNumber + 1)))}
              disabled={!quantityValid || quantityNumber >= available}
              sx={{ border: 1, borderColor: "divider", width: 48, height: 48 }}
            >
              <AddRounded />
            </IconButton>
          </Stack>

          {stores.length > 1 && (
            <TextField
              select
              size="small"
              label="Take it from"
              value={source.locationId}
              onChange={(event) => setSourceId(event.target.value)}
            >
              {stores.map((store) => (
                <MenuItem key={store.locationId} value={store.locationId}>
                  {store.locationName}
                  {store.kind === "Van" ? " (van)" : ""} ({formatQuantity(store.quantity)}{" "}
                  {item.unit})
                </MenuItem>
              ))}
            </TextField>
          )}

          <Button
            variant="contained"
            size="large"
            disabled={saving || !quantityValid || selected === null}
            onClick={book}
            startIcon={saving ? <CircularProgress size={18} color="inherit" /> : null}
            sx={{ minHeight: 52 }}
          >
            {saving
              ? "Booking…"
              : selected === null
                ? "Choose a job"
                : selected === NO_JOB
                  ? `Take ${formatQuantity(quantity)} ${item.unit}`
                  : `Book out ${formatQuantity(quantity)} to ${selectedJob?.name ?? "the job"}`}
          </Button>
        </>
      )}

      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Button onClick={onScanNext} size="small" sx={{ minHeight: 44 }}>
          Scan another
        </Button>
        <Button onClick={onOpenItem} size="small" sx={{ minHeight: 44 }}>
          Open item page
        </Button>
      </Stack>

      {recentItems.filter((entry) => entry.id !== item.id).length > 0 && (
        <Stack spacing={0.5}>
          <Typography variant="caption" color="text.secondary">
            Recent
          </Typography>
          <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
            {recentItems
              .filter((entry) => entry.id !== item.id)
              .map((entry) => (
                <Chip
                  key={entry.id}
                  size="small"
                  variant="outlined"
                  label={entry.name}
                  onClick={() => onPickRecent(entry.id)}
                />
              ))}
          </Stack>
        </Stack>
      )}
    </Stack>
  );
}

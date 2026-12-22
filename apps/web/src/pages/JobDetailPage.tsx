import AddRounded from "@mui/icons-material/AddRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import type {
  ItemDetailView,
  JobDetailView,
  JobEventKind,
  LocationBalanceView,
  LocationView,
  ReservationView,
} from "@stockcontrol/contracts";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactElement,
} from "react";
import { useParams, useSearchParams } from "react-router-dom";

import { ApiError } from "../api/ApiClient";
import { useUsageTask } from "../usage/useUsageTask";
import { useApi, useResource } from "../api/ApiContext";
import { useOffline, useReloadWhenSent } from "../offline/OfflineContext";
import { useAuth } from "../auth/AuthContext";
import { useCapability } from "../auth/useCapability";
import {
  ErrorState,
  formatAmount,
  formatDate,
  formatDateTime,
  formatTransactionTime,
  formatQuantity,
  LoadingRows,
  PageHeader,
  transactionKindLabels,
} from "../components/DataStates";
import { ReserveDialog } from "../components/ReserveDialog";
import { StockOperationDialog } from "../components/StockOperationDialog";
import { ItemAvatar } from "../components/ItemAvatar";
import { JobCosting } from "./jobs/JobCosting";
import { FinishJobDialog, JobReasonDialog, PutBackDialog } from "./jobs/JobStockDialogs";
import { buildJobStockRows, isToTake, waitingToSend } from "./jobs/job-stock";
import { canPickAny, OnSite, TakeButton, ToTake, type JobStockActions } from "./jobs/JobStock";
import { useStockPicking } from "./jobs/useStockPicking";
import { decimalInputSlotProps, decimalText } from "../components/decimal-input";
import { SectionHeading } from "../components/Rows";
import { BackLink, StickyAction } from "../layout/PageChrome";

function asApiError(caught: unknown): ApiError {
  return caught instanceof ApiError
    ? caught
    : new ApiError(0, "network.unreachable", "Could not reach StockControl.");
}

function CollectDialog({
  reservation,
  onClose,
  onDone,
}: {
  readonly reservation: ReservationView;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement {
  const api = useApi();
  const [sourceLocationId, setSourceLocationId] = useState("");
  /* Defaults to the whole remainder; a smaller collection is allowed. */
  const [quantity, setQuantity] = useState(formatQuantity(reservation.quantityOutstanding));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiError | undefined>(undefined);
  const taskDone = useUsageTask("take-to-site");

  const loadItem = useCallback(
    (signal: AbortSignal) => api.getItem(reservation.itemId, signal),
    [api, reservation.itemId],
  );
  const item = useResource(loadItem);
  const stores = (item.data?.balances ?? []).filter(
    (balance) => balance.kind === "Store" && Number(balance.quantity) > 0,
  );
  const selectedSourceLocationId = sourceLocationId || stores[0]?.locationId || "";
  const selectedSource = stores.find((store) => store.locationId === selectedSourceLocationId);

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setSubmitting(true);
    setError(undefined);

    void api
      .collect(
        reservation.id,
        { sourceLocationId: selectedSourceLocationId, quantity },
        `Take ${formatQuantity(quantity)} × ${reservation.itemName} to site`,
      )
      .then(() => {
        taskDone();
        onDone();
        onClose();
      })
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setSubmitting(false));
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Take stock to site</DialogTitle>
      <form onSubmit={handleSubmit} noValidate>
        <DialogContent dividers>
          <Stack spacing={2.5}>
            <Stack direction="row" spacing={1} alignItems="center">
              <ItemAvatar
                name={reservation.itemName}
                photoUrl={reservation.itemPhotoUrl}
                size={32}
              />
              <Typography variant="body2" color="text.secondary">
                {reservation.itemReference} — {reservation.itemName}.{" "}
                {formatAmount(reservation.quantityOutstanding, reservation.unit)} still to take.
              </Typography>
            </Stack>
            {error !== undefined && !error.hasFieldErrors && (
              <Alert severity={error.isPermissionDenied ? "warning" : "error"} role="alert">
                {error.message}
              </Alert>
            )}
            {/*
              Where the stores come from. A failed or slow load used to read as
              "No store is holding this item", telling the person the stock
              was not there when the request had simply not come back.
            */}
            {item.status === "error" && (
              <Alert
                severity="warning"
                role="alert"
                action={
                  <Button color="inherit" size="small" onClick={item.reload}>
                    Try again
                  </Button>
                }
              >
                The stores holding this item could not be loaded. This does not mean it is out of
                stock.
              </Alert>
            )}
            <TextField
              select
              required
              label="Take from store"
              value={selectedSourceLocationId}
              onChange={(event) => setSourceLocationId(event.target.value)}
              disabled={submitting}
              error={error?.fieldError("sourceLocationId") !== undefined}
              helperText={
                error?.fieldError("sourceLocationId") ??
                (selectedSource === undefined
                  ? "Choose the store where this item is held."
                  : `${formatAmount(selectedSource.quantity, reservation.unit)} is held here.`)
              }
            >
              {stores.length === 0 && (
                <MenuItem value="" disabled>
                  {item.status === "ready"
                    ? "No store is holding this item"
                    : item.status === "loading"
                      ? "Loading the stores…"
                      : "The stores could not be loaded"}
                </MenuItem>
              )}
              {stores.map((balance) => (
                <MenuItem key={balance.locationId} value={balance.locationId}>
                  {balance.locationCode} ({formatQuantity(balance.quantity)})
                </MenuItem>
              ))}
            </TextField>
            <TextField
              required
              label="Quantity"
              value={quantity}
              onChange={(event) => setQuantity(decimalText(event.target.value))}
              disabled={submitting}
              slotProps={decimalInputSlotProps}
              error={error?.fieldError("quantity") !== undefined}
              helperText={
                error?.fieldError("quantity") ??
                "Take all of it or enter a smaller amount. The rest stays set aside for the job."
              }
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={submitting || selectedSourceLocationId === "" || quantity.trim().length === 0}
          >
            {submitting ? "Taking…" : "Take to site"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function ReleaseDialog({
  reservation,
  onClose,
  onDone,
}: {
  readonly reservation: ReservationView;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement {
  const api = useApi();
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiError | undefined>(undefined);

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setSubmitting(true);
    setError(undefined);

    void api
      .release(reservation.id, { reason })
      .then(() => {
        onDone();
        onClose();
      })
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setSubmitting(false));
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Don't need the rest</DialogTitle>
      <form onSubmit={handleSubmit} noValidate>
        <DialogContent dividers>
          <Stack spacing={2.5}>
            <Typography variant="body2" color="text.secondary">
              Frees up the {formatAmount(reservation.quantityOutstanding, reservation.unit)} still
              in stores so others can take it. Anything already taken to site stays there.
            </Typography>
            {error !== undefined && !error.hasFieldErrors && (
              <Alert severity={error.isPermissionDenied ? "warning" : "error"} role="alert">
                {error.message}
              </Alert>
            )}
            <TextField
              required
              autoFocus
              multiline
              minRows={2}
              label="Reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={submitting}
              error={error?.fieldError("reason") !== undefined}
              helperText={error?.fieldError("reason") ?? "Recorded against your name."}
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            color="warning"
            disabled={submitting || reason.trim().length === 0}
          >
            {submitting ? "Saving…" : "Free it up"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/**
 * Who is working this job. Assignment is what puts a job on somebody's Overview
 * and drives their "assigned to me" filter, so it is managed here rather than
 * buried in an edit form.
 */
function AssigneesPanel({
  job,
  canManage,
  onChanged,
}: {
  readonly job: JobDetailView;
  readonly canManage: boolean;
  readonly onChanged: () => void;
}): ReactElement {
  const api = useApi();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | undefined>(undefined);
  const loadUsers = useCallback(
    (signal: AbortSignal) => (adding ? api.listUsers(signal) : Promise.resolve(undefined)),
    [api, adding],
  );
  const users = useResource(loadUsers);
  const assignedIds = new Set(job.assignees.map((person) => person.userId));
  const candidates = (users.data?.users ?? []).filter(
    (person) => person.isActive && !assignedIds.has(person.id),
  );

  const change = (action: Promise<unknown>): void => {
    setBusy(true);
    setError(undefined);
    void action
      .then(() => {
        setAdding(false);
        onChanged();
      })
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setBusy(false));
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ py: 1 }}>
        <Typography variant="h3" component="h2">
          Who is on this job
        </Typography>
        {canManage && job.status === "Open" && (
          <Button size="small" onClick={() => setAdding((open) => !open)}>
            {adding ? "Done" : "Assign someone"}
          </Button>
        )}
      </Stack>
      <Box sx={{ py: 1 }}>
        {error !== undefined && (
          <Alert severity="error" role="alert" sx={{ mb: 2 }}>
            {error.message}
          </Alert>
        )}

        {job.assignees.length === 0 ? (
          <Typography color="text.secondary">
            Nobody is assigned yet. Assigned people see this job on their Overview.
          </Typography>
        ) : (
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {job.assignees.map((person) => (
              <Chip
                key={person.userId}
                label={`${person.displayName} · ${person.role}`}
                variant="outlined"
                {...(canManage && job.status === "Open"
                  ? {
                      onDelete: () => change(api.unassignJob(job.id, person.userId)),
                      disabled: busy,
                    }
                  : {})}
              />
            ))}
          </Stack>
        )}

        {adding && (
          <Box sx={{ mt: 2, maxWidth: 360 }}>
            <TextField
              select
              fullWidth
              label="Add someone"
              value=""
              disabled={busy}
              onChange={(event) => change(api.assignJob(job.id, event.target.value))}
              helperText={
                candidates.length === 0 ? "Everyone active is already on this job." : undefined
              }
            >
              {candidates.map((person) => (
                <MenuItem key={person.id} value={person.id}>
                  {person.displayName} — {person.role}
                </MenuItem>
              ))}
            </TextField>
          </Box>
        )}
      </Box>
    </Box>
  );
}

/** "stock" is both lists together, where there is room; a phone has a tab for each. */
type JobTab = "stock" | "take" | "site" | "cost" | "people" | "activity";

/** The latest few movements are enough on the job itself; the rest is one press away. */
const ACTIVITY_ROWS = 5;

/*
 * Keyed by the address so that going from one record to another starts a fresh
 * page. The loader keeps what it last fetched on screen while it fetches, which
 * is right for a refresh and wrong here: after scanning item B the page kept
 * showing item A, with working buttons that posted stock against A.
 */
export function JobDetailPage(): ReactElement {
  const { jobId = "" } = useParams<{ jobId: string }>();

  return <JobDetailPageContent key={jobId} />;
}

function JobDetailPageContent(): ReactElement {
  const api = useApi();
  const { jobId = "" } = useParams<{ jobId: string }>();
  const [params, setParams] = useSearchParams();
  const reservationId = params.get("reservation");
  const canReserve = useCapability("reserve");
  const canCollect = useCapability("collect");
  const canRelease = useCapability("releaseReservation");
  const canManageJobs = useCapability("manageJobs");
  const canManageStock = useCapability("manageStock");

  const [reserving, setReserving] = useState(false);
  const [collecting, setCollecting] = useState<ReservationView | null>(null);
  const [releasing, setReleasing] = useState<ReservationView | null>(null);
  const [closing, setClosing] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [closeError, setCloseError] = useState<ApiError | undefined>(undefined);
  /*
   * Stock left at a closed job's site goes back to a store through the same
   * transfer the item page offers, started from the site so nobody has to
   * remember which location it was in.
   */
  const [returning, setReturning] = useState<{
    readonly item: ItemDetailView;
    readonly locations: readonly LocationView[];
    readonly siteLocationId: string;
  } | null>(null);
  const [returnError, setReturnError] = useState<string | null>(null);
  const [puttingBack, setPuttingBack] = useState<LocationBalanceView | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [sendingBack, setSendingBack] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const { user } = useAuth();
  /* The Cost tab only exists for people the server sent costs to, so ask for it by name only then. */
  const requestedTab = params.get("tab");

  const startReturn = (itemId: string, siteLocationId: string): void => {
    setReturnError(null);
    void Promise.all([api.getItem(itemId), api.listLocations()])
      .then(([item, { locations }]) => setReturning({ item, locations, siteLocationId }))
      .catch((caught: unknown) => setReturnError(asApiError(caught).message));
  };

  const load = useCallback((signal: AbortSignal) => api.getJob(jobId, signal), [api, jobId]);
  const job = useResource(load);
  useReloadWhenSent(job.reload);
  const data = job.data;
  const focusedReservation = data?.reservations.find(
    (reservation) => reservation.id === reservationId,
  );
  const focusId = focusedReservation?.id;
  const { queue } = useOffline();
  const waiting = useMemo(() => waitingToSend(queue), [queue]);
  const rows = useMemo(
    () => (data === undefined ? [] : buildJobStockRows(data, waiting)),
    [data, waiting],
  );
  const toTake = data?.status === "Open" ? rows.filter(isToTake) : [];
  const onSite = rows.filter((row) => row.onSite > 0);
  const picking = useStockPicking(rows, waiting, job.reload);
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up("md"));

  useEffect(() => {
    if (focusId === undefined) return;
    const row = document.getElementById(`reservation-${focusId}`);
    row?.scrollIntoView({ block: "center" });
    row?.focus({ preventScroll: true });
  }, [focusId]);

  const handleClose = (): void => {
    setClosing(true);
    setCloseError(undefined);

    void api
      .closeJob(jobId)
      .then(() => {
        setConfirmingClose(false);
        return job.reload();
      })
      .catch((caught: unknown) => setCloseError(asApiError(caught)))
      .finally(() => setClosing(false));
  };

  /*
   * Presentation only: the server refuses an engineer who is not assigned. The
   * office finishes on an engineer's behalf, so it sees the button on any job.
   */
  const canFinish =
    data !== undefined &&
    data.status === "Open" &&
    data.finish === null &&
    canCollect &&
    (canManageJobs || data.assignees.some((person) => person.userId === user?.id));
  const openReservations = (data?.reservations ?? []).filter(
    (reservation) => reservation.status === "Open",
  );
  const earlier = (data?.reservations ?? []).filter((reservation) => reservation.status !== "Open");
  /*
   * On a phone the list that has something in it opens first, so a job that has
   * all been taken does not greet anybody with an empty page.
   */
  const stockTab: JobTab = wide
    ? "stock"
    : requestedTab === "take" || requestedTab === "site"
      ? requestedTab
      : toTake.length === 0 && onSite.length > 0
        ? "site"
        : "take";
  const tab: JobTab =
    requestedTab === "people" || requestedTab === "activity"
      ? requestedTab
      : requestedTab === "cost" && data?.costing !== null && data?.costing !== undefined
        ? "cost"
        : stockTab;

  const setAsideButton = data?.status === "Open" && canReserve && (
    <Button
      variant={wide ? "contained" : "outlined"}
      startIcon={<AddRounded />}
      data-help-target="job-reserve"
      onClick={() => setReserving(true)}
      sx={wide ? {} : { mt: 1.5, width: "100%" }}
    >
      Set aside stock
    </Button>
  );
  const finishButton = canFinish && (!canManageJobs || onSite.length > 0) && (
    <Button
      variant={wide || canManageJobs ? "outlined" : "contained"}
      data-track="job.finish"
      onClick={() => setFinishing(true)}
    >
      {canManageJobs ? "Count what was used" : "I've finished this job"}
    </Button>
  );
  const allTaken = onSite.filter((row) => !toTake.includes(row));
  const stockActions = (shown: JobDetailView): JobStockActions => ({
    job: shown,
    canCollect,
    canRelease,
    canManageStock,
    onCollect: setCollecting,
    onRelease: setReleasing,
    onPutBack: setPuttingBack,
    onReturn: startReturn,
  });
  /*
   * An engineer's phone holds one main button at a time: taking stock while
   * there is some to take, and finishing beside what is on site.
   */
  const finishUnderList = !wide && !canManageJobs;

  return (
    <Box>
      <BackLink to="/jobs" label="Jobs" />

      {job.status === "error" && job.error !== undefined && (
        <ErrorState error={job.error} onRetry={job.reload} />
      )}

      {job.status === "loading" && data === undefined && <LoadingRows rows={8} />}

      {data !== undefined && (
        <>
          <PageHeader
            title={data.name}
            detail={
              <Box
                data-help-target="job-summary"
                sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}
              >
                <span>
                  {[
                    data.number,
                    data.customer,
                    `started ${formatDate(data.createdAt)}`,
                    ...(data.closedAt === null ? [] : [`closed ${formatDate(data.closedAt)}`]),
                  ].join(", ")}
                </span>
                {data.status === "Closed" && <Chip size="small" label="Closed" />}
                {data.status === "Open" && data.finish !== null && (
                  <Chip size="small" color="warning" label="Waiting to be checked" />
                )}
              </Box>
            }
            actions={
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                {wide && setAsideButton}
                {/*
                 * One way to end a job per person. An engineer says they have
                 * finished; Office closes it. Office only sees the "count what
                 * was used" step when there is stock on site to count, because
                 * with nothing out there it has nothing to ask.
                 */}
                {!finishUnderList && finishButton}
                {data.status === "Open" && canManageJobs && (
                  <Button
                    variant="outlined"
                    color="warning"
                    data-help-target="job-close"
                    onClick={() => setConfirmingClose(true)}
                    disabled={closing}
                  >
                    {closing ? "Closing…" : data.finish === null ? "Close job" : "Check and close"}
                  </Button>
                )}
                {data.status === "Closed" && canManageJobs && (
                  <Button variant="outlined" onClick={() => setReopening(true)}>
                    Reopen job
                  </Button>
                )}
              </Stack>
            }
          />

          <Stack spacing={3}>
            {closeError !== undefined && (
              <Alert severity="error" role="alert">
                {closeError.message}
              </Alert>
            )}

            {data.status === "Open" && data.finish !== null && (
              <Alert
                severity="success"
                data-testid="ready-to-close"
                action={
                  canManageJobs ? (
                    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
                      <Button
                        color="inherit"
                        size="small"
                        onClick={() => setConfirmingClose(true)}
                        disabled={closing}
                        sx={{ whiteSpace: "nowrap" }}
                      >
                        Check and close
                      </Button>
                      <Button
                        color="inherit"
                        size="small"
                        onClick={() => setSendingBack(true)}
                        disabled={closing}
                        sx={{ whiteSpace: "nowrap" }}
                      >
                        Send back
                      </Button>
                    </Stack>
                  ) : undefined
                }
              >
                <strong>Finished, waiting to be checked.</strong> {data.finish.finishedByName}{" "}
                finished this job on {formatDateTime(data.finish.finishedAt)}.
                {data.finish.lines.length > 0 && (
                  <>
                    {" "}
                    {data.finish.lines
                      .map(
                        (line) =>
                          `${line.itemName}: ${formatQuantity(line.quantityUsed)} used, ${formatQuantity(line.quantityPutBack)} brought back, ${formatQuantity(line.quantityLeft)} left`,
                      )
                      .join(" · ")}
                  </>
                )}
              </Alert>
            )}

            {data.status === "Closed" && data.finish !== null && (
              <Alert severity="info" data-testid="signed-off">
                {data.finish.finishedByName} finished this job on{" "}
                {formatDateTime(data.finish.finishedAt)}
                {data.finish.signedOff === null
                  ? "."
                  : `, and ${data.finish.signedOff.actorName} checked and closed it on ${formatDateTime(data.finish.signedOff.at)}.`}
              </Alert>
            )}

            <Tabs
              value={tab}
              onChange={(_event, next: JobTab) => {
                setParams(
                  (current) => {
                    const updated = new URLSearchParams(current);
                    if (next === "stock") {
                      updated.delete("tab");
                    } else {
                      updated.set("tab", next);
                    }
                    return updated;
                  },
                  { replace: true },
                );
              }}
              variant="scrollable"
              scrollButtons={false}
              aria-label="Job sections"
            >
              {wide ? (
                <Tab value="stock" label="Stock" />
              ) : (
                [
                  <Tab key="take" value="take" label={`To take ${String(toTake.length)}`} />,
                  <Tab key="site" value="site" label={`On site ${String(onSite.length)}`} />,
                ]
              )}
              {data.costing !== null && <Tab value="cost" label="Cost" />}
              <Tab value="people" label="People" />
              <Tab value="activity" label="Activity" />
            </Tabs>

            {tab === stockTab && (
              <Stack spacing={2} data-help-target="job-reservations">
                {picking.taken !== undefined && (
                  <Alert severity="success" role="status" onClose={picking.dismissTaken}>
                    {picking.taken}
                  </Alert>
                )}
                {tab === "stock" && rows.length === 0 && (
                  <Typography color="text.secondary" sx={{ py: 1 }}>
                    Nothing is set aside for this job, and nothing is on its site.
                  </Typography>
                )}
                {(tab === "take" || (tab === "stock" && toTake.length > 0)) && (
                  <ToTake
                    {...stockActions(data)}
                    rows={toTake}
                    picking={picking}
                    focusId={focusId}
                    wide={wide}
                    after={wide ? undefined : setAsideButton}
                  />
                )}
                {tab === "site" && <OnSite {...stockActions(data)} rows={onSite} />}
                {tab === "stock" && allTaken.length > 0 && (
                  <OnSite
                    {...stockActions(data)}
                    rows={allTaken}
                    title={data.status === "Open" ? "All taken" : "On site"}
                  />
                )}

                {returnError !== null && (
                  <Alert severity="error" role="alert" onClose={() => setReturnError(null)}>
                    {returnError}
                  </Alert>
                )}

                {earlier.length > 0 && (
                  <Box>
                    <Button
                      size="small"
                      aria-expanded={showEarlier}
                      onClick={() => setShowEarlier((open) => !open)}
                      sx={{ minHeight: 44 }}
                    >
                      {showEarlier ? "Hide" : "Show"} earlier lines ({earlier.length})
                    </Button>
                    {showEarlier && (
                      <Stack component="ul" spacing={1} sx={{ m: 0, pl: 2.5 }}>
                        {earlier.map((reservation) => (
                          <Typography component="li" variant="body2" key={reservation.id}>
                            {reservation.itemReference} — {reservation.itemName}:{" "}
                            {formatAmount(reservation.quantityReserved, reservation.unit)},{" "}
                            {formatQuantity(reservation.quantityCollected)} collected ·{" "}
                            {reservation.status} · {reservation.createdByName}
                          </Typography>
                        ))}
                      </Stack>
                    )}
                  </Box>
                )}

                {/* Last, so the room it leaves for itself comes after everything else. */}
                {tab === "take" && canPickAny(toTake, canCollect) && (
                  <StickyAction>
                    <TakeButton rows={toTake} picking={picking} canCollect={canCollect} />
                  </StickyAction>
                )}
                {finishUnderList &&
                  finishButton !== false &&
                  (tab === "site" || toTake.length === 0) && (
                    <StickyAction>{finishButton}</StickyAction>
                  )}
              </Stack>
            )}

            {tab === "cost" && data.costing !== null && (
              <JobCosting costing={data.costing} jobNumber={data.number} />
            )}

            {tab === "people" && (
              <AssigneesPanel job={data} canManage={canManageJobs} onChanged={job.reload} />
            )}

            {tab === "activity" && (
              <Stack spacing={2}>
                {data.events.length > 0 && (
                  <Box data-testid="job-history">
                    <SectionHeading title="History" />
                    <Stack
                      component="ul"
                      spacing={1.5}
                      sx={{ m: 0, p: 0, py: 1, listStyle: "none" }}
                    >
                      {data.events.map((event) => (
                        <Typography component="li" key={`${event.kind}-${event.at}`}>
                          <strong>{jobEventLabel(event.kind)}</strong> by {event.actorName} on{" "}
                          {formatDateTime(event.at)}
                          {event.note !== null && <>: “{event.note}”</>}
                        </Typography>
                      ))}
                    </Stack>
                  </Box>
                )}

                <Box>
                  <SectionHeading title="Stock movements" />
                  {data.recentTransactions.length === 0 ? (
                    <Box sx={{ py: 2 }}>
                      <Typography color="text.secondary">Nothing has happened yet.</Typography>
                    </Box>
                  ) : (
                    <>
                      <TableContainer>
                        <Table size="small" aria-label="Job activity">
                          <TableHead>
                            <TableRow>
                              <TableCell>When</TableCell>
                              <TableCell>What</TableCell>
                              <TableCell>Part</TableCell>
                              <TableCell align="right">Quantity</TableCell>
                              <TableCell>Who</TableCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {data.recentTransactions
                              .slice(0, showAllActivity ? undefined : ACTIVITY_ROWS)
                              .map((transaction) => (
                                <TableRow key={transaction.id}>
                                  <TableCell sx={{ whiteSpace: "nowrap" }}>
                                    {formatTransactionTime(transaction)}
                                  </TableCell>
                                  <TableCell>
                                    <Chip
                                      label={transactionKindLabels[transaction.kind]}
                                      size="small"
                                      variant="outlined"
                                    />
                                  </TableCell>
                                  <TableCell>
                                    <Typography>{transaction.itemName}</Typography>
                                    <Typography variant="body2" color="text.secondary">
                                      {transaction.itemReference}
                                    </Typography>
                                  </TableCell>
                                  <TableCell align="right">
                                    {formatAmount(transaction.quantity, transaction.unit)}
                                  </TableCell>
                                  <TableCell>{transaction.actorName}</TableCell>
                                </TableRow>
                              ))}
                          </TableBody>
                        </Table>
                      </TableContainer>
                      {data.recentTransactions.length > ACTIVITY_ROWS && (
                        <Box sx={{ px: 1.5, py: 1 }}>
                          <Button size="small" onClick={() => setShowAllActivity((all) => !all)}>
                            {showAllActivity
                              ? "Show fewer"
                              : `See all ${String(data.recentTransactions.length)}`}
                          </Button>
                        </Box>
                      )}
                    </>
                  )}
                </Box>
              </Stack>
            )}
          </Stack>

          {reserving && (
            <ReserveDialog
              job={data}
              onClose={() => setReserving(false)}
              onDone={(_, id) => {
                if (id !== null)
                  setParams(
                    (current) => {
                      const next = new URLSearchParams(current);
                      next.set("reservation", id);
                      return next;
                    },
                    { replace: true },
                  );
                job.reload();
              }}
            />
          )}
          {returning !== null && (
            <StockOperationDialog
              operation="transfer"
              initialLocationId={returning.siteLocationId}
              item={returning.item}
              locations={returning.locations}
              onClose={() => setReturning(null)}
              onCompleted={() => {
                setReturning(null);
                void job.reload();
              }}
            />
          )}
          {puttingBack !== null && (
            <PutBackDialog
              job={data}
              balance={puttingBack}
              onClose={() => setPuttingBack(null)}
              onDone={() => {
                setPuttingBack(null);
                void job.reload();
              }}
            />
          )}
          {finishing && (
            <FinishJobDialog
              job={data}
              onClose={() => setFinishing(false)}
              onDone={() => {
                setFinishing(false);
                void job.reload();
              }}
            />
          )}
          {sendingBack && (
            <JobReasonDialog
              title={`Send ${data.number} back`}
              intro="The engineer who finished it is told why and can finish it again. Stock the finish already moved stays as it is."
              confirmLabel="Send back"
              busyLabel="Sending back…"
              send={(reason) => api.sendJobBack(jobId, reason)}
              onClose={() => setSendingBack(false)}
              onDone={() => {
                setSendingBack(false);
                void job.reload();
              }}
            />
          )}
          {reopening && (
            <JobReasonDialog
              title={`Reopen ${data.number}`}
              intro="The job goes back to Open. Stock already used or brought back stays as recorded, and stock that was freed up when it closed is not set aside again."
              confirmLabel="Reopen job"
              busyLabel="Reopening…"
              send={(reason) => api.reopenJob(jobId, reason)}
              onClose={() => setReopening(false)}
              onDone={() => {
                setReopening(false);
                void job.reload();
              }}
            />
          )}
          {collecting !== null && (
            <CollectDialog
              reservation={collecting}
              onClose={() => setCollecting(null)}
              onDone={job.reload}
            />
          )}
          {releasing !== null && (
            <ReleaseDialog
              reservation={releasing}
              onClose={() => setReleasing(null)}
              onDone={job.reload}
            />
          )}
          {/*
           * Releasing one reservation asks for a written reason; closing the job
           * releases every one of them at once. The larger act was the one with
           * no question attached, so it gets asked here — with the count, so the
           * consequence is a number rather than a warning.
           */}
          <Dialog
            open={confirmingClose}
            onClose={() => setConfirmingClose(false)}
            fullWidth
            maxWidth="xs"
          >
            <DialogTitle>
              {data.finish === null ? "Close" : "Check and close"} {data.number}?
            </DialogTitle>
            <DialogContent>
              <DialogContentText>
                {openReservations.length === 0
                  ? "Nothing is still set aside for this job."
                  : `This frees up the ${String(openReservations.length)} line${
                      openReservations.length === 1 ? "" : "s"
                    } still set aside and gives that stock back to stores.`}
                {data.jobSiteStock.length > 0 &&
                  ` The ${String(data.jobSiteStock.length)} item${
                    data.jobSiteStock.length === 1 ? "" : "s"
                  } already taken to site stay there.`}
              </DialogContentText>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmingClose(false)} disabled={closing}>
                Cancel
              </Button>
              <Button variant="contained" color="warning" onClick={handleClose} disabled={closing}>
                {closing ? "Closing…" : data.finish === null ? "Close job" : "Check and close"}
              </Button>
            </DialogActions>
          </Dialog>
        </>
      )}
    </Box>
  );
}

function jobEventLabel(kind: JobEventKind): string {
  return kind === "SignedOff"
    ? "Checked and closed"
    : kind === "SentBack"
      ? "Sent back"
      : "Reopened";
}

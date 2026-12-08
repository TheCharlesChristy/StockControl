import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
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
  Divider,
  Link,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import type {
  ItemDetailView,
  JobDetailView,
  JobEventKind,
  LocationBalanceView,
  LocationView,
  ReservationView,
} from "@stockcontrol/contracts";
import { useCallback, useEffect, useState, type FormEvent, type ReactElement } from "react";
import { Link as RouterLink, useParams, useSearchParams } from "react-router-dom";

import { ApiError } from "../api/ApiClient";
import { useApi, useResource } from "../api/ApiContext";
import { useAuth } from "../auth/AuthContext";
import { useCapability } from "../auth/useCapability";
import {
  ErrorState,
  formatDateTime,
  formatQuantity,
  LoadingRows,
  PageHeader,
  StatTile,
  StatTileGrid,
  transactionKindLabels,
} from "../components/DataStates";
import { ReserveDialog } from "../components/ReserveDialog";
import { StockOperationDialog } from "../components/StockOperationDialog";
import { ItemAvatar } from "../components/ItemAvatar";
import { JobCosting } from "./jobs/JobCosting";
import { FinishJobDialog, JobReasonDialog, PutBackDialog } from "./jobs/JobStockDialogs";
import { decimalInputSlotProps, decimalText } from "../components/decimal-input";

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
      .collect(reservation.id, { sourceLocationId: selectedSourceLocationId, quantity })
      .then(() => {
        onDone();
        onClose();
      })
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setSubmitting(false));
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Collect stock to site</DialogTitle>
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
                {formatQuantity(reservation.quantityOutstanding)} {reservation.unit} remaining to
                collect.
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
                  : `${formatQuantity(selectedSource.quantity)} ${reservation.unit} is held here.`)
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
                "Take all of it or enter a smaller amount. The rest stays committed to the job."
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
            {submitting ? "Collecting…" : "Collect to site"}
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
      <DialogTitle>Release remaining stock</DialogTitle>
      <form onSubmit={handleSubmit} noValidate>
        <DialogContent dividers>
          <Stack spacing={2.5}>
            <Typography variant="body2" color="text.secondary">
              Gives back the {formatQuantity(reservation.quantityOutstanding)} {reservation.unit}{" "}
              still in stores. Anything already collected stays at the job site.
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
            {submitting ? "Releasing…" : "Release remaining"}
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
    <Paper variant="outlined">
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{ px: 2.5, py: 2 }}
      >
        <Typography variant="h3" component="h2">
          Who is on this job
        </Typography>
        {canManage && job.status === "Open" && (
          <Button size="small" onClick={() => setAdding((open) => !open)}>
            {adding ? "Done" : "Assign someone"}
          </Button>
        )}
      </Stack>
      <Divider />
      <Box sx={{ px: 2.5, py: 2 }}>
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
    </Paper>
  );
}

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
  const { user } = useAuth();

  const startReturn = (itemId: string, siteLocationId: string): void => {
    setReturnError(null);
    void Promise.all([api.getItem(itemId), api.listLocations()])
      .then(([item, { locations }]) => setReturning({ item, locations, siteLocationId }))
      .catch((caught: unknown) => setReturnError(asApiError(caught).message));
  };

  const load = useCallback((signal: AbortSignal) => api.getJob(jobId, signal), [api, jobId]);
  const job = useResource(load);
  const data = job.data;
  const focusedReservation = data?.reservations.find(
    (reservation) => reservation.id === reservationId,
  );
  const focusId = focusedReservation?.id;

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

  return (
    <Box>
      <Button component={RouterLink} to="/jobs" startIcon={<ArrowBackRounded />} sx={{ mb: 1.5 }}>
        Back to jobs
      </Button>

      {job.status === "error" && job.error !== undefined && (
        <ErrorState error={job.error} onRetry={job.reload} />
      )}

      {job.status === "loading" && data === undefined && <LoadingRows rows={8} />}

      {data !== undefined && (
        <>
          <PageHeader
            eyebrow={data.number}
            title={data.name}
            description={`${data.customer} · created ${formatDateTime(data.createdAt)}`}
            actions={
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                {data.status === "Open" && canReserve && (
                  <Button
                    variant="contained"
                    data-help-target="job-reserve"
                    onClick={() => setReserving(true)}
                  >
                    Reserve for this job
                  </Button>
                )}
                {canFinish && (
                  <Button variant="outlined" onClick={() => setFinishing(true)}>
                    Finish job
                  </Button>
                )}
                {data.status === "Open" && canManageJobs && (
                  <Button
                    variant="outlined"
                    color="warning"
                    data-help-target="job-close"
                    onClick={() => setConfirmingClose(true)}
                    disabled={closing}
                  >
                    {closing
                      ? "Closing…"
                      : data.finish === null
                        ? "Close job"
                        : "Sign off and close"}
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
                        Sign off and close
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
                <strong>Finished, waiting for sign-off.</strong> {data.finish.finishedByName}{" "}
                finished this job on {formatDateTime(data.finish.finishedAt)}.
                {data.finish.lines.length > 0 && (
                  <>
                    {" "}
                    {data.finish.lines
                      .map(
                        (line) =>
                          `${line.itemName}: ${formatQuantity(line.quantityUsed)} used, ${formatQuantity(line.quantityPutBack)} put back, ${formatQuantity(line.quantityLeft)} left`,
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
                  : `, and ${data.finish.signedOff.actorName} signed it off on ${formatDateTime(data.finish.signedOff.at)}.`}
              </Alert>
            )}

            {data.status === "Open" && data.jobSiteStock.length > 0 && (
              <Alert severity="info">
                {data.jobSiteStock.length} item
                {data.jobSiteStock.length === 1 ? " is" : "s are"} sitting at this job site. Closing
                the job releases stock still committed to it but leaves that stock where it is.
              </Alert>
            )}

            <StatTileGrid helpTarget="job-summary">
              <StatTile
                label="Status"
                value={
                  data.status === "Open" && data.finish !== null
                    ? "Waiting for sign-off"
                    : data.status
                }
                tone={data.status === "Open" ? "primary" : "neutral"}
                caption={data.closedAt === null ? undefined : `Closed ${formatDate(data.closedAt)}`}
              />
              <StatTile label="Open commitments" value={String(openReservations.length)} />
              <StatTile label="Items at site" value={String(data.jobSiteStock.length)} />
            </StatTileGrid>

            <AssigneesPanel job={data} canManage={canManageJobs} onChanged={job.reload} />

            {data.events.length > 0 && (
              <Paper variant="outlined" data-testid="job-history">
                <Typography variant="h3" component="h2" sx={{ px: 2.5, py: 2 }}>
                  History
                </Typography>
                <Divider />
                <Stack
                  component="ul"
                  spacing={1.5}
                  sx={{ m: 0, px: 2.5, py: 2, listStyle: "none" }}
                >
                  {data.events.map((event) => (
                    <Typography component="li" key={`${event.kind}-${event.at}`}>
                      <strong>{jobEventLabel(event.kind)}</strong> by {event.actorName} on{" "}
                      {formatDateTime(event.at)}
                      {event.note !== null && <>: “{event.note}”</>}
                    </Typography>
                  ))}
                </Stack>
              </Paper>
            )}

            {data.costing !== null && <JobCosting costing={data.costing} jobNumber={data.number} />}

            <Paper variant="outlined">
              <Typography variant="h3" component="h2" sx={{ px: 2.5, py: 2 }}>
                Stock committed to this job
              </Typography>
              <Divider />
              {data.reservations.length === 0 ? (
                <Box sx={{ px: 2.5, py: 3 }}>
                  <Typography color="text.secondary">
                    Nothing is committed to this job yet.
                  </Typography>
                </Box>
              ) : (
                <TableContainer data-help-target="job-reservations">
                  <Table size="small" aria-label="Reservations">
                    <TableHead>
                      <TableRow>
                        <TableCell>Item</TableCell>
                        <TableCell align="right">Committed</TableCell>
                        <TableCell align="right">At site</TableCell>
                        <TableCell align="right">Remaining</TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell>Committed by</TableCell>
                        <TableCell align="right" />
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.reservations.map((reservation) => (
                        <TableRow
                          key={reservation.id}
                          id={`reservation-${reservation.id}`}
                          tabIndex={reservation.id === focusId ? -1 : undefined}
                          selected={reservation.id === focusId}
                        >
                          <TableCell>
                            <Stack direction="row" spacing={1} alignItems="center">
                              <ItemAvatar
                                name={reservation.itemName}
                                photoUrl={reservation.itemPhotoUrl}
                                size={32}
                              />
                              <Box>
                                <Link
                                  component={RouterLink}
                                  to={`/inventory/${reservation.itemId}`}
                                  underline="hover"
                                >
                                  {reservation.itemReference}
                                </Link>
                                <Typography variant="body2" color="text.secondary">
                                  {reservation.itemName}
                                </Typography>
                              </Box>
                            </Stack>
                          </TableCell>
                          {/*
                           * With the unit, because "127 · 50.8 · 76.2" on its
                           * own does not say whether those are metres or items,
                           * and the reservation has always carried it.
                           */}
                          <TableCell align="right">
                            {formatQuantity(reservation.quantityReserved)} {reservation.unit}
                          </TableCell>
                          <TableCell align="right">
                            {formatQuantity(reservation.quantityCollected)} {reservation.unit}
                          </TableCell>
                          <TableCell align="right" sx={{ fontWeight: 750 }}>
                            {formatQuantity(reservation.quantityOutstanding)} {reservation.unit}
                          </TableCell>
                          <TableCell>
                            <Chip
                              label={reservation.status}
                              size="small"
                              variant="outlined"
                              color={reservation.status === "Open" ? "primary" : "default"}
                            />
                          </TableCell>
                          <TableCell>{reservation.createdByName}</TableCell>
                          <TableCell align="right">
                            {reservation.status === "Open" && (
                              <Stack direction="row" spacing={1} justifyContent="flex-end">
                                {canCollect && (
                                  <Button size="small" onClick={() => setCollecting(reservation)}>
                                    Collect to site
                                  </Button>
                                )}
                                {canRelease && (
                                  <Button
                                    size="small"
                                    color="warning"
                                    onClick={() => setReleasing(reservation)}
                                  >
                                    Release remaining
                                  </Button>
                                )}
                              </Stack>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Paper>

            <Paper variant="outlined">
              <Typography variant="h3" component="h2" sx={{ px: 2.5, py: 2 }}>
                Stock already at site
              </Typography>
              <Divider />
              {data.jobSiteStock.length === 0 ? (
                <Box sx={{ px: 2.5, py: 3 }}>
                  <Typography color="text.secondary">
                    Nothing has been collected onto this site.
                  </Typography>
                </Box>
              ) : (
                <TableContainer>
                  <Table size="small" aria-label="Stock at the job site">
                    <TableHead>
                      <TableRow>
                        <TableCell>Item</TableCell>
                        <TableCell align="right">Quantity</TableCell>
                        {((data.status === "Closed" && canManageStock) ||
                          (data.status === "Open" && canCollect)) && <TableCell />}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.jobSiteStock.map((balance) => (
                        <TableRow key={`${balance.locationId}-${balance.locationName}`}>
                          <TableCell>{balance.locationName}</TableCell>
                          <TableCell align="right">
                            {formatQuantity(balance.quantity)}
                            {balance.unit === undefined ? "" : ` ${balance.unit}`}
                          </TableCell>
                          {data.status === "Open" && canCollect && (
                            <TableCell align="right">
                              {balance.itemId !== undefined && (
                                <Button
                                  size="small"
                                  sx={{ minHeight: 44 }}
                                  onClick={() => setPuttingBack(balance)}
                                >
                                  Put back
                                </Button>
                              )}
                            </TableCell>
                          )}
                          {data.status === "Closed" && canManageStock && (
                            <TableCell align="right">
                              {balance.itemId !== undefined && (
                                <Button
                                  size="small"
                                  sx={{ minHeight: 44 }}
                                  onClick={() =>
                                    startReturn(balance.itemId ?? "", balance.locationId)
                                  }
                                >
                                  Return to a store
                                </Button>
                              )}
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Paper>

            {returnError !== null && (
              <Alert severity="error" role="alert" onClose={() => setReturnError(null)}>
                {returnError}
              </Alert>
            )}

            <Paper variant="outlined">
              <Typography variant="h3" component="h2" sx={{ px: 2.5, py: 2 }}>
                Activity
              </Typography>
              <Divider />
              {data.recentTransactions.length === 0 ? (
                <Box sx={{ px: 2.5, py: 3 }}>
                  <Typography color="text.secondary">Nothing has happened yet.</Typography>
                </Box>
              ) : (
                <TableContainer>
                  <Table size="small" aria-label="Job activity">
                    <TableHead>
                      <TableRow>
                        <TableCell>When</TableCell>
                        <TableCell>What</TableCell>
                        <TableCell>Item</TableCell>
                        <TableCell align="right">Quantity</TableCell>
                        <TableCell>Who</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.recentTransactions.map((transaction) => (
                        <TableRow key={transaction.id}>
                          <TableCell sx={{ whiteSpace: "nowrap" }}>
                            {formatDateTime(transaction.occurredAt)}
                          </TableCell>
                          <TableCell>
                            <Chip
                              label={transactionKindLabels[transaction.kind]}
                              size="small"
                              variant="outlined"
                            />
                          </TableCell>
                          <TableCell>
                            <Stack direction="row" spacing={1} alignItems="center">
                              <ItemAvatar
                                name={transaction.itemName}
                                photoUrl={transaction.itemPhotoUrl}
                                size={32}
                              />
                              <Box>
                                <Typography>{transaction.itemReference}</Typography>
                                <Typography variant="body2" color="text.secondary">
                                  {transaction.itemName}
                                </Typography>
                              </Box>
                            </Stack>
                          </TableCell>
                          <TableCell align="right">
                            {formatQuantity(transaction.quantity)} {transaction.unit}
                          </TableCell>
                          <TableCell>{transaction.actorName}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Paper>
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
              intro="The job goes back to Open. Stock already used or put back stays as recorded, and commitments released when it closed are not brought back."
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
              {data.finish === null ? "Close" : "Sign off and close"} {data.number}?
            </DialogTitle>
            <DialogContent>
              <DialogContentText>
                {openReservations.length === 0
                  ? "Nothing is still reserved against this job."
                  : `This releases ${String(openReservations.length)} open commitment${
                      openReservations.length === 1 ? "" : "s"
                    } and gives that stock back to stores.`}
                {data.jobSiteStock.length > 0 &&
                  ` The ${String(data.jobSiteStock.length)} item${
                    data.jobSiteStock.length === 1 ? "" : "s"
                  } already collected stay at the job site.`}
              </DialogContentText>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmingClose(false)} disabled={closing}>
                Cancel
              </Button>
              <Button variant="contained" color="warning" onClick={handleClose} disabled={closing}>
                {closing ? "Closing…" : data.finish === null ? "Close job" : "Sign off and close"}
              </Button>
            </DialogActions>
          </Dialog>
        </>
      )}
    </Box>
  );
}

function jobEventLabel(kind: JobEventKind): string {
  return kind === "SignedOff" ? "Signed off" : kind === "SentBack" ? "Sent back" : "Reopened";
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

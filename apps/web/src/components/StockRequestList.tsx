import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link,
  List,
  ListItem,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type {
  LocationBalanceView,
  StockRequestStatus,
  StockRequestView,
} from "@stockcontrol/contracts";
import { useState, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { ApiError } from "../api/ApiClient";
import { useApi } from "../api/ApiContext";
import { useAuth } from "../auth/AuthContext";
import { formatDateTime, formatQuantity } from "./DataStates";
import { ItemAvatar } from "./ItemAvatar";
import { decimalInputSlotProps, decimalText } from "./decimal-input";

function reservationPath(request: StockRequestView): string | null {
  return request.status === "Approved" && request.jobId !== null && request.reservationId !== null
    ? `/jobs/${request.jobId}?reservation=${request.reservationId}`
    : null;
}

type StatusColour = "default" | "success" | "warning" | "error";

const STATUS_COLOURS: Readonly<Record<StockRequestStatus, StatusColour>> = {
  Pending: "warning",
  Approved: "success",
  Rejected: "error",
  Cancelled: "default",
};

const STATUS_LABELS: Readonly<Record<StockRequestStatus, string>> = {
  Pending: "Waiting",
  Approved: "Approved",
  Rejected: "Rejected",
  Cancelled: "Withdrawn",
};

interface StockRequestListProps {
  readonly requests: readonly StockRequestView[];
  /** Whether to offer Approve and Reject. The server checks this again. */
  readonly canReview: boolean;
  readonly onChanged?: () => void;
  /** Lay each row out top to bottom, for a narrow column on a board. */
  readonly stacked?: boolean;
}

interface DecisionDialogState {
  readonly request: StockRequestView;
  readonly kind: "approve" | "reject";
}

export function StockRequestList({
  requests,
  canReview,
  onChanged,
  stacked = false,
}: StockRequestListProps): ReactElement {
  const api = useApi();
  const { user } = useAuth();
  const [dialog, setDialog] = useState<DecisionDialogState | null>(null);
  const [approved, setApproved] = useState<StockRequestView | null>(null);
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [withdrawal, setWithdrawal] = useState<StockRequestView | null>(null);
  /*
   * A van top-up is approved by moving the parts out of a store, so the office
   * is asked which one. Only stores that hold some of the part are offered.
   */
  const [sources, setSources] = useState<readonly LocationBalanceView[]>([]);
  const [sourceId, setSourceId] = useState("");
  const [loadingSources, setLoadingSources] = useState(false);

  const open = (request: StockRequestView, kind: "approve" | "reject"): void => {
    setDialog({ request, kind });
    setQuantity(request.quantity);
    setNote("");
    setSources([]);
    setSourceId("");

    if (kind === "approve" && request.vanId !== null) {
      setLoadingSources(true);
      api
        .getItem(request.itemId)
        .then((item) => {
          const stores = item.balances
            .filter((balance) => balance.kind === "Store" && Number(balance.quantity) > 0)
            .sort((left, right) => Number(right.quantity) - Number(left.quantity));
          setSources(stores);
          setSourceId(stores[0]?.locationId ?? "");
        })
        .catch((cause: unknown) =>
          setError(
            cause instanceof ApiError
              ? cause
              : new ApiError(0, "network.unreachable", "Could not reach StockControl."),
          ),
        )
        .finally(() => setLoadingSources(false));
    }
    setError(null);
  };

  const close = (): void => {
    setDialog(null);
    setError(null);
  };

  const submit = (): void => {
    if (dialog === null) {
      return;
    }

    setBusy(true);
    setError(null);

    const action =
      dialog.kind === "approve"
        ? api.approveStockRequest(dialog.request.id, {
            quantity,
            decisionNote: note.length === 0 ? null : note,
            ...(dialog.request.vanId !== null && sourceId !== ""
              ? { sourceLocationId: sourceId }
              : {}),
          })
        : api.rejectStockRequest(dialog.request.id, note);

    action
      .then((updated) => {
        if (updated.status === "Approved") setApproved(updated);
        close();
        onChanged?.();
      })
      .catch((cause: unknown) => {
        setError(
          cause instanceof ApiError
            ? cause
            : new ApiError(0, "network.unreachable", "Could not reach StockControl."),
        );
      })
      .finally(() => setBusy(false));
  };

  const withdraw = (request: StockRequestView): void => {
    setBusy(true);
    setError(null);
    api
      .cancelStockRequest(request.id)
      .then(() => {
        setWithdrawal(null);
        onChanged?.();
      })
      .catch((cause: unknown) => {
        setError(
          cause instanceof ApiError
            ? cause
            : new ApiError(0, "network.unreachable", "Could not reach StockControl."),
        );
      })
      .finally(() => setBusy(false));
  };

  /*
   * Lines raised in one basket are shown as one ask. A group is kept where its
   * first line sits in the list, so the queue's own order is untouched.
   */
  const groups: StockRequestView[][] = [];
  const byBatch = new Map<string, StockRequestView[]>();

  for (const request of requests) {
    const existing = request.batchId === null ? undefined : byBatch.get(request.batchId);

    if (existing !== undefined) {
      existing.push(request);
      continue;
    }

    const group = [request];
    groups.push(group);
    if (request.batchId !== null) byBatch.set(request.batchId, group);
  }

  const renderRow = (request: StockRequestView, inGroup: boolean): ReactElement => (
    <ListItem
      key={request.id}
      divider={!inGroup}
      sx={{ display: "block", py: inGroup ? 1.25 : 2, ...(inGroup ? { px: 0 } : {}) }}
    >
      <Stack
        direction={stacked ? "column" : { xs: "column", sm: "row" }}
        spacing={1}
        justifyContent="space-between"
        alignItems={stacked ? "flex-start" : { xs: "flex-start", sm: "center" }}
      >
        <Box>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: "wrap" }}>
            <Chip
              label={STATUS_LABELS[request.status]}
              size="small"
              color={STATUS_COLOURS[request.status]}
              variant="outlined"
            />
            <Stack direction="row" spacing={1} alignItems="center">
              <ItemAvatar name={request.itemName} photoUrl={request.itemPhotoUrl} size={32} />
              <Link component={RouterLink} to={`/inventory/${request.itemId}`} underline="hover">
                {request.itemReference} — {request.itemName}
              </Link>
            </Stack>
            <Typography component="span" sx={{ fontWeight: 700 }}>
              {formatQuantity(request.quantity)} {request.unit}
            </Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {request.reference}
            {!inGroup && ` · ${request.requestedByName} · ${formatDateTime(request.createdAt)}`}
            {!inGroup &&
              request.jobNumber !== null &&
              ` · for ${request.jobNumber} ${request.jobName}`}
            {!inGroup && request.vanName !== null && ` · top-up for ${request.vanName}`}
          </Typography>
          {!inGroup && request.note !== null && (
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              “{request.note}”
            </Typography>
          )}
          {request.decisionNote !== null && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {request.decidedByName}: {request.decisionNote}
            </Typography>
          )}
        </Box>

        {reservationPath(request) !== null && (
          <Button component={RouterLink} to={reservationPath(request)!} size="small">
            See the job
          </Button>
        )}
        {request.status === "Pending" && (
          <Stack direction="row" spacing={1}>
            {canReview && (
              <>
                <Button size="small" variant="contained" onClick={() => open(request, "approve")}>
                  Approve
                </Button>
                <Button size="small" onClick={() => open(request, "reject")}>
                  Reject
                </Button>
              </>
            )}
            {user?.id === request.requestedById && (
              <Button size="small" disabled={busy} onClick={() => setWithdrawal(request)}>
                Withdraw request
              </Button>
            )}
          </Stack>
        )}
      </Stack>
    </ListItem>
  );

  return (
    <>
      {error !== null && dialog === null && (
        <Alert severity="error" role="alert" sx={{ m: 2 }}>
          {error.message}
        </Alert>
      )}
      {approved !== null && (
        <Alert severity="success" onClose={() => setApproved(null)} sx={{ m: 2 }}>
          {approved.reference} approved for {formatQuantity(approved.quantity)} {approved.unit}
          {approved.jobNumber !== null && ` on ${approved.jobNumber} ${approved.jobName ?? ""}`}.
          {reservationPath(approved) !== null && (
            <Button component={RouterLink} to={reservationPath(approved)!}>
              See the job
            </Button>
          )}
        </Alert>
      )}
      <List disablePadding sx={requests.length === 0 ? { display: "none" } : undefined}>
        {groups.map((group) => {
          const [first] = group;

          if (first === undefined) return null;
          if (group.length === 1) return renderRow(first, false);

          return (
            <ListItem
              key={first.batchId ?? first.id}
              divider
              sx={{ display: "block", py: 2 }}
              data-testid="request-basket"
            >
              <Typography sx={{ fontWeight: 700 }}>
                {first.requestedByName} asked for {group.length} parts
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {formatDateTime(first.createdAt)}
                {first.jobNumber !== null && ` · for ${first.jobNumber} ${first.jobName}`}
                {first.vanName !== null && ` · top-up for ${first.vanName}`}
              </Typography>
              {first.note !== null && (
                <Typography variant="body2" sx={{ mt: 0.5 }}>
                  “{first.note}”
                </Typography>
              )}
              <List disablePadding sx={{ mt: 1, pl: 2, borderLeft: 3, borderColor: "divider" }}>
                {group.map((request) => renderRow(request, true))}
              </List>
            </ListItem>
          );
        })}
      </List>

      <Dialog open={dialog !== null} onClose={close} fullWidth maxWidth="xs">
        <DialogTitle>
          {dialog?.kind === "approve" ? "Approve request" : "Reject request"}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {dialog?.kind === "approve" && (
              <>
                <TextField
                  label="Quantity to approve"
                  slotProps={decimalInputSlotProps}
                  value={quantity}
                  onChange={(event) => setQuantity(decimalText(event.target.value))}
                  helperText={
                    dialog.request.vanName !== null
                      ? `Approving moves this into ${dialog.request.vanName} from the store below.`
                      : dialog.request.jobNumber === null
                        ? "No job was named, so this records the decision without setting anything aside."
                        : `Approving sets this aside for ${dialog.request.jobNumber}.`
                  }
                  error={error?.fieldError("quantity") !== undefined}
                  fullWidth
                />
                {dialog.request.vanId !== null && (
                  <TextField
                    select
                    required
                    label="Take the parts from"
                    value={sourceId}
                    onChange={(event) => setSourceId(event.target.value)}
                    error={error?.fieldError("sourceLocationId") !== undefined}
                    helperText={
                      error?.fieldError("sourceLocationId") ??
                      (loadingSources
                        ? "Finding the stores that hold it…"
                        : sources.length === 0
                          ? "No store holds any of this part right now."
                          : undefined)
                    }
                    fullWidth
                  >
                    {sources.map((store) => (
                      <MenuItem key={store.locationId} value={store.locationId}>
                        {store.locationName} ({formatQuantity(store.quantity)} {dialog.request.unit}
                        )
                      </MenuItem>
                    ))}
                  </TextField>
                )}
                <TextField
                  label="Note (optional)"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  multiline
                  minRows={2}
                  fullWidth
                />
              </>
            )}

            {dialog?.kind === "reject" && (
              <TextField
                label="Why reject this request?"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                multiline
                minRows={2}
                required
                error={error?.fieldError("decisionNote") !== undefined}
                helperText={error?.fieldError("decisionNote")}
                fullWidth
              />
            )}

            {error !== null && !error.hasFieldErrors && (
              <Alert severity={error.isPermissionDenied ? "warning" : "error"}>
                {error.message}
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="contained"
            onClick={submit}
            disabled={
              busy ||
              (dialog?.kind === "reject" && note.trim().length === 0) ||
              (dialog?.kind === "approve" && dialog.request.vanId !== null && sourceId === "")
            }
          >
            {dialog?.kind === "approve" ? "Approve" : "Reject"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={withdrawal !== null}
        onClose={() => setWithdrawal(null)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>Withdraw this request?</DialogTitle>
        <DialogContent>
          <Typography color="text.secondary">
            This removes the request from the review queue. The item history keeps a record of the
            withdrawal.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setWithdrawal(null)} disabled={busy}>
            Keep request
          </Button>
          <Button
            variant="contained"
            color="warning"
            onClick={() => {
              if (withdrawal !== null) {
                withdraw(withdrawal);
              }
            }}
            disabled={busy}
          >
            Withdraw request
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

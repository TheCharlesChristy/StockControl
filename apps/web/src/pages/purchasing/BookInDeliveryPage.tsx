import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import CheckCircleRounded from "@mui/icons-material/CheckCircleRounded";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  IconButton,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type {
  ItemSummaryView,
  PurchaseOrderDetailView,
  PurchaseOrderSummaryView,
} from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";
import { Link as RouterLink, useNavigate, useSearchParams } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { useAuth } from "../../auth/AuthContext";
import { ErrorState, formatDate, LoadingRows, PageHeader } from "../../components/DataStates";
import { useDebouncedValue } from "../../hooks/use-debounced-value";
import { orderStatusColours, orderStatusLabels } from "./order-format";
import { ReceiveOrderDialog } from "./ReceiveOrderDialog";

/**
 * Where a delivery is booked in, whichever button was pressed to get here.
 * The question a person has when a van pulls up is "which order is this?", so
 * the page is just the orders that are waiting. Photographing a delivery note
 * or adding a part by hand is for the delivery that is on no order, and sits
 * underneath as the exception rather than beside the orders as a second choice.
 */
export function BookInDeliveryPage(): ReactElement {
  const api = useApi();
  const loadOrders = useCallback(
    (signal: AbortSignal) => api.listPurchaseOrders({}, signal),
    [api],
  );
  const orders = useResource(loadOrders);
  const [opening, setOpening] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [receiving, setReceiving] = useState<PurchaseOrderDetailView | null>(null);
  const [booked, setBooked] = useState<PurchaseOrderDetailView | null>(null);

  const waiting = (orders.data ?? []).filter(
    ({ status }) => status === "Sent" || status === "PartReceived",
  );
  const notSent = (orders.data ?? []).filter(({ status }) => status === "Draft");

  const open = useCallback(
    (order: PurchaseOrderSummaryView): void => {
      setOpening(order.id);
      setProblem(null);
      void api
        .getPurchaseOrder(order.id)
        .then(setReceiving)
        .catch((caught: unknown) => setProblem(asApiError(caught).message))
        .finally(() => setOpening(null));
    },
    [api],
  );

  /* The Buying overview links straight to one order, so its box opens without a second tap. */
  const [params] = useSearchParams();
  const wanted = params.get("order");
  const loadWanted = useCallback(
    async (signal: AbortSignal) => (wanted === null ? null : api.getPurchaseOrder(wanted, signal)),
    [api, wanted],
  );
  const wantedOrder = useResource(loadWanted);
  const [dismissed, setDismissed] = useState(false);
  const offered =
    !dismissed &&
    wantedOrder.data !== undefined &&
    wantedOrder.data !== null &&
    wantedOrder.data.status !== "Received" &&
    wantedOrder.data.status !== "Cancelled"
      ? wantedOrder.data
      : null;
  const dialogOrder = receiving ?? offered;

  return (
    <Box>
      <PageHeader
        eyebrow="Buying"
        title="Book in a delivery"
        description="Tap the order that has arrived, then say how much of each part came."
        leading={
          <IconButton component={RouterLink} to="/purchasing" aria-label="Back to Buying">
            <ArrowBackRounded />
          </IconButton>
        }
      />

      {problem !== null && (
        <Alert severity="error" role="alert" onClose={() => setProblem(null)} sx={{ mb: 2 }}>
          {problem}
        </Alert>
      )}

      {booked !== null && <Booked order={booked} onAnother={() => setBooked(null)} />}

      {booked === null && (
        <Stack spacing={3}>
          {orders.status === "loading" && orders.data === undefined && (
            <LoadingRows rows={3} label="Loading the orders" />
          )}
          {orders.status === "error" && orders.error !== undefined && (
            <ErrorState error={orders.error} onRetry={orders.reload} />
          )}
          {orders.data !== undefined && (
            <>
              <Stack spacing={1.5} component="section" aria-label="Orders waiting for delivery">
                <Typography variant="h6" component="h2">
                  Orders waiting for delivery
                </Typography>
                {waiting.length === 0 && (
                  <Typography color="text.secondary">
                    No order is waiting for a delivery. If something has arrived anyway, use the
                    last section on this page.
                  </Typography>
                )}
                {waiting.map((order) => (
                  <OrderChoice
                    key={order.id}
                    order={order}
                    busy={opening !== null}
                    loading={opening === order.id}
                    onChoose={() => open(order)}
                  />
                ))}
              </Stack>

              {notSent.length > 0 && (
                <Stack spacing={1.5} component="section" aria-label="Orders not sent yet">
                  <Typography variant="h6" component="h2">
                    Not marked as sent yet
                  </Typography>
                  <Typography color="text.secondary">
                    These were never marked as sent. If one of them has arrived, you can still book
                    it in.
                  </Typography>
                  {notSent.map((order) => (
                    <OrderChoice
                      key={order.id}
                      order={order}
                      busy={opening !== null}
                      loading={opening === order.id}
                      onChoose={() => open(order)}
                    />
                  ))}
                </Stack>
              )}

              <NotOnAnOrder />
            </>
          )}
        </Stack>
      )}

      {dialogOrder !== null && (
        <ReceiveOrderDialog
          order={dialogOrder}
          onClose={() => {
            setReceiving(null);
            setDismissed(true);
          }}
          onReceived={(updated) => {
            setReceiving(null);
            setDismissed(true);
            setBooked(updated);
            orders.reload();
          }}
        />
      )}
    </Box>
  );
}

function OrderChoice({
  order,
  busy,
  loading,
  onChoose,
}: {
  readonly order: PurchaseOrderSummaryView;
  readonly busy: boolean;
  readonly loading: boolean;
  readonly onChoose: () => void;
}): ReactElement {
  return (
    <Paper variant="outlined" sx={{ p: 0 }}>
      <Button
        fullWidth
        disabled={busy}
        onClick={onChoose}
        aria-label={`${order.reference} from ${order.supplierName}`}
        sx={{
          justifyContent: "space-between",
          textAlign: "left",
          p: 2,
          gap: 2,
          color: "text.primary",
          textTransform: "none",
        }}
      >
        <Box>
          <Typography sx={{ fontWeight: 800 }}>
            {order.reference} · {order.supplierName}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {order.lineCount} {order.lineCount === 1 ? "part" : "parts"}
            {order.sentAt === null ? "" : ` · ordered ${formatDate(order.sentAt)}`}
            {order.expectedOn === null ? "" : ` · due ${formatDate(order.expectedOn)}`}
          </Typography>
        </Box>
        <Chip
          size="small"
          color={orderStatusColours[order.status]}
          label={loading ? "Opening…" : orderStatusLabels[order.status]}
        />
      </Button>
    </Paper>
  );
}

function Booked({
  order,
  onAnother,
}: {
  readonly order: PurchaseOrderDetailView;
  readonly onAnother: () => void;
}): ReactElement {
  const complete = order.status === "Received";

  return (
    <Paper variant="outlined" sx={{ p: 3 }}>
      <Stack spacing={2}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <CheckCircleRounded color="success" />
          <Typography variant="h6" component="h2">
            Booked in
          </Typography>
        </Stack>
        <Typography>
          {complete
            ? `Everything on ${order.reference} from ${order.supplierName} has arrived.`
            : `Some of ${order.reference} from ${order.supplierName} is still to come. Book in the rest when it arrives, or cancel the order if it is not coming.`}
        </Typography>
        <Typography color="text.secondary">
          Got the supplier's invoice? Add it to the order so it can be checked against what arrived.
        </Typography>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          <Button variant="contained" component={RouterLink} to={`/purchasing/orders/${order.id}`}>
            Open the order
          </Button>
          <Button onClick={onAnother}>Book in another delivery</Button>
        </Stack>
      </Stack>
    </Paper>
  );
}

/**
 * The delivery that is on no order. Where photographs can be read this opens
 * the photo flow; everywhere else the part is found here and received on its
 * own page, so the exception always has a way through.
 */
function NotOnAnOrder(): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const { features } = useAuth();
  const [text, setText] = useState("");
  const search = useDebouncedValue(text.trim(), 250);
  const load = useCallback(
    async (signal: AbortSignal) =>
      features.stockCapture || search.length === 0
        ? undefined
        : api.listItems({ search, limit: 8 }, signal),
    [api, features.stockCapture, search],
  );
  const found = useResource(load);
  const options: readonly ItemSummaryView[] = (found.data?.rows ?? []).filter(
    ({ isActive }) => isActive,
  );

  return (
    <Stack spacing={1.5} component="section" aria-label="A delivery that is not on an order">
      <Typography variant="h6" component="h2">
        It is not on any of these
      </Typography>
      {features.stockCapture ? (
        <>
          <Typography color="text.secondary">
            Photograph the delivery note and the parts are read for you to check, or add them by
            hand.
          </Typography>
          <Box>
            <Button variant="outlined" component={RouterLink} to="/stock-capture">
              Photograph or add by hand
            </Button>
          </Box>
        </>
      ) : (
        <>
          <Typography color="text.secondary">
            Find the part that arrived and add it to stock.
          </Typography>
          <Autocomplete
            options={options}
            loading={found.status === "loading" && search.length > 0}
            filterOptions={(all) => all}
            getOptionLabel={(item) => `${item.reference} · ${item.name}`}
            noOptionsText={search.length === 0 ? "Start typing a part" : "No part matches"}
            onInputChange={(_event, next, reason) => {
              if (reason === "input") setText(next);
              if (reason === "clear") setText("");
            }}
            onChange={(_event, item) => {
              if (item !== null) void navigate(`/inventory/${item.id}?receive=1`);
            }}
            renderInput={(params) => (
              <TextField {...params} label="Find the part" placeholder="Name, code or barcode" />
            )}
          />
        </>
      )}
    </Stack>
  );
}

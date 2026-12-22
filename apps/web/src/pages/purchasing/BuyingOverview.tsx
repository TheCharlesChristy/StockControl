import { Alert, Box, Button, Chip, Paper, Stack, Typography } from "@mui/material";
import type {
  InvoiceSummaryView,
  PurchaseOrderDetailView,
  PurchaseOrderSummaryView,
} from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement, type ReactNode } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { Board, BoardColumn } from "../../components/Board";
import { ErrorState, formatDate, LoadingRows } from "../../components/DataStates";
import { formatPounds } from "../../money";
import { ReceiveOrderDialog } from "./ReceiveOrderDialog";

/**
 * Where every order is, in the four places it can be waiting, so nobody has to
 * open orders one at a time to find what needs doing. An order sits in exactly
 * one column, chosen from its status and its invoices, and its card carries the
 * next button. An order whose invoices are all paid is finished and is not here.
 */
export function BuyingOverview(): ReactElement {
  const api = useApi();
  const loadOrders = useCallback(
    (signal: AbortSignal) => api.listPurchaseOrders({}, signal),
    [api],
  );
  const loadInvoices = useCallback((signal: AbortSignal) => api.listInvoices({}, signal), [api]);
  const orders = useResource(loadOrders);
  const invoices = useResource(loadInvoices);
  const [opening, setOpening] = useState<string | null>(null);
  const [receiving, setReceiving] = useState<PurchaseOrderDetailView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  /* A delivery is confirmed in a box over the board, so nobody leaves it to do so. */
  const confirmDelivery = (order: PurchaseOrderSummaryView): void => {
    setOpening(order.id);
    setProblem(null);
    void api
      .getPurchaseOrder(order.id)
      .then(setReceiving)
      .catch((caught: unknown) => setProblem(asApiError(caught).message))
      .finally(() => setOpening(null));
  };

  if (orders.error !== undefined && orders.data === undefined) {
    return <ErrorState error={orders.error} onRetry={orders.reload} />;
  }
  if (invoices.error !== undefined && invoices.data === undefined) {
    return <ErrorState error={invoices.error} onRetry={invoices.reload} />;
  }
  if (orders.data === undefined || invoices.data === undefined) {
    return <LoadingRows rows={4} label="Loading what needs doing" />;
  }

  const live = invoices.data.filter(({ paymentStatus }) => paymentStatus !== "Void");
  const invoiced = new Set(live.map(({ purchaseOrderId }) => purchaseOrderId));
  const toSend = orders.data.filter(({ status }) => status === "Draft");
  const waiting = orders.data.filter(
    ({ status }) => status === "Sent" || status === "PartReceived",
  );
  const needsInvoice = orders.data.filter(
    ({ status, id }) => status === "Received" && !invoiced.has(id),
  );
  const toPay = live
    .filter(({ paymentStatus }) => paymentStatus !== "Paid")
    .sort(
      (left, right) =>
        Number(right.overdue) - Number(left.overdue) ||
        (left.dueOn ?? "9999").localeCompare(right.dueOn ?? "9999"),
    );

  return (
    <Stack spacing={2}>
      {problem !== null && (
        <Alert severity="error" role="alert" onClose={() => setProblem(null)}>
          {problem}
        </Alert>
      )}
      <Board columns={4}>
        <BoardColumn
          title="To send"
          count={toSend.length}
          empty="No orders are waiting to be sent."
        >
          {toSend.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              action={{ label: "Send or print", to: `/purchasing/orders/${order.id}` }}
            />
          ))}
        </BoardColumn>
        <BoardColumn title="On its way" count={waiting.length} empty="No order is on its way.">
          {waiting.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              note={
                order.status === "PartReceived"
                  ? "Some has arrived"
                  : order.expectedOn === null
                    ? undefined
                    : `Due ${formatDate(order.expectedOn)}`
              }
              action={{
                label: order.status === "PartReceived" ? "Confirm the rest" : "Confirm delivery",
                onClick: () => confirmDelivery(order),
                busy: opening !== null,
              }}
            />
          ))}
        </BoardColumn>
        <BoardColumn
          title="Needs an invoice"
          count={needsInvoice.length}
          empty="Every delivered order has an invoice."
        >
          {needsInvoice.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              action={{ label: "Add the invoice", to: `/purchasing/orders/${order.id}` }}
            />
          ))}
        </BoardColumn>
        <BoardColumn title="To pay" count={toPay.length} empty="No invoice is waiting.">
          {toPay.map((invoice) => (
            <InvoiceCard key={invoice.id} invoice={invoice} />
          ))}
        </BoardColumn>
      </Board>
      {receiving !== null && (
        <ReceiveOrderDialog
          order={receiving}
          onClose={() => setReceiving(null)}
          onReceived={() => {
            setReceiving(null);
            orders.reload();
            invoices.reload();
          }}
        />
      )}
    </Stack>
  );
}

type CardAction =
  | { readonly label: string; readonly to: string }
  | { readonly label: string; readonly onClick: () => void; readonly busy: boolean };

/**
 * One order or invoice: who it is with, its number and its total, then the next
 * step. The column already says what state it is in, so the card only speaks up
 * about what the column does not say.
 */
function BoardCard({
  to,
  supplier,
  reference,
  total,
  note,
  action,
  actionName,
}: {
  readonly to: string;
  readonly supplier: string;
  readonly reference: string;
  readonly total: string | null;
  readonly note?: ReactNode;
  readonly action: CardAction;
  readonly actionName: string;
}): ReactElement {
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography
        component={RouterLink}
        to={to}
        sx={{
          display: "block",
          fontSize: "1.0625rem",
          fontWeight: 700,
          lineHeight: 1.3,
          color: "primary.main",
          textDecoration: "none",
          "&:hover": { textDecoration: "underline" },
        }}
      >
        {supplier}
      </Typography>
      <Box
        sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 1.25 }}
      >
        <Typography variant="body2" color="text.secondary" sx={{ minWidth: 0 }}>
          {reference}
        </Typography>
        {total !== null && (
          <Typography sx={{ fontSize: "1.0625rem", fontWeight: 700 }}>
            {formatPounds(total)}
          </Typography>
        )}
      </Box>
      {note}
      <Button
        fullWidth
        variant="contained"
        sx={{ mt: 1.5 }}
        aria-label={actionName}
        {...("to" in action
          ? { component: RouterLink, to: action.to }
          : { onClick: action.onClick, disabled: action.busy })}
      >
        {action.label}
      </Button>
    </Paper>
  );
}

function OrderCard({
  order,
  note,
  action,
}: {
  readonly order: PurchaseOrderSummaryView;
  readonly note?: string | undefined;
  readonly action: CardAction;
}): ReactElement {
  return (
    <BoardCard
      to={`/purchasing/orders/${order.id}`}
      supplier={order.supplierName}
      reference={order.reference}
      total={order.totalCost}
      note={note !== undefined && <Typography variant="body2">{note}</Typography>}
      action={action}
      actionName={`${action.label}, ${order.reference}`}
    />
  );
}

function InvoiceCard({ invoice }: { readonly invoice: InvoiceSummaryView }): ReactElement {
  const label = invoice.checked ? "Mark as paid" : "Check it";
  const to = `/purchasing/invoices/${invoice.id}`;

  return (
    <BoardCard
      to={to}
      supplier={invoice.supplierName}
      reference={invoice.invoiceNumber ?? "Number not entered"}
      total={invoice.grossTotal}
      note={
        invoice.dueOn !== null &&
        (invoice.overdue ? (
          <Chip
            size="small"
            color="error"
            label={`Due ${formatDate(invoice.dueOn)}, overdue`}
            sx={{ mt: 0.75 }}
          />
        ) : (
          <Typography variant="body2">Due {formatDate(invoice.dueOn)}</Typography>
        ))
      }
      action={{ label, to }}
      actionName={`${label}, ${invoice.invoiceNumber ?? "invoice"} from ${invoice.supplierName}`}
    />
  );
}

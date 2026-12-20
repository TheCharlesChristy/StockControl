import { Box, Button, Chip, Paper, Stack, Typography } from "@mui/material";
import type { InvoiceSummaryView, PurchaseOrderSummaryView } from "@stockcontrol/contracts";
import { useCallback, type ReactElement, type ReactNode } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { ErrorState, formatDate, LoadingRows } from "../../components/DataStates";
import { formatPounds } from "../../money";
import { orderStatusColours, orderStatusLabels } from "./order-format";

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
    <Box
      sx={{
        display: "grid",
        gap: 2,
        gridTemplateColumns: {
          xs: "minmax(0, 1fr)",
          md: "repeat(2, minmax(0, 1fr))",
          xl: "repeat(4, minmax(0, 1fr))",
        },
        alignItems: "start",
      }}
    >
      <Column title="To send" count={toSend.length} empty="No orders are waiting to be sent.">
        {toSend.map((order) => (
          <OrderCard
            key={order.id}
            order={order}
            note="Not sent yet"
            action={{ label: "Send or print", to: `/purchasing/orders/${order.id}` }}
          />
        ))}
      </Column>
      <Column
        title="Waiting for delivery"
        count={waiting.length}
        empty="Nothing is waiting for a delivery."
      >
        {waiting.map((order) => (
          <OrderCard
            key={order.id}
            order={order}
            note={
              order.status === "PartReceived"
                ? "Some has arrived, some is still to come"
                : order.expectedOn === null
                  ? "Ordered"
                  : `Ordered · due ${formatDate(order.expectedOn)}`
            }
            action={{ label: "Book in a delivery", to: `/book-in?order=${order.id}` }}
          />
        ))}
      </Column>
      <Column
        title="Needs an invoice"
        count={needsInvoice.length}
        empty="Every delivered order has an invoice."
      >
        {needsInvoice.map((order) => (
          <OrderCard
            key={order.id}
            order={order}
            note="All delivered · no invoice yet"
            action={{ label: "Add the invoice", to: `/purchasing/orders/${order.id}` }}
          />
        ))}
      </Column>
      <Column title="To check and pay" count={toPay.length} empty="No invoice is waiting.">
        {toPay.map((invoice) => (
          <InvoiceCard key={invoice.id} invoice={invoice} />
        ))}
      </Column>
    </Box>
  );
}

function Column({
  title,
  count,
  empty,
  children,
}: {
  readonly title: string;
  readonly count: number;
  readonly empty: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Paper
      variant="outlined"
      component="section"
      aria-label={title}
      sx={{ p: 2, bgcolor: "background.default" }}
    >
      <Stack spacing={1.5}>
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between" }}>
          <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 800 }}>
            {title}
          </Typography>
          <Chip size="small" label={count} color={count > 0 ? "primary" : "default"} />
        </Stack>
        {count === 0 ? <Typography color="text.secondary">{empty}</Typography> : children}
      </Stack>
    </Paper>
  );
}

function OrderCard({
  order,
  note,
  action,
}: {
  readonly order: PurchaseOrderSummaryView;
  readonly note: string;
  readonly action: { readonly label: string; readonly to: string };
}): ReactElement {
  return (
    <Paper variant="outlined" sx={{ p: 1.5 }}>
      <Stack spacing={1}>
        <Box>
          <Typography
            component={RouterLink}
            to={`/purchasing/orders/${order.id}`}
            sx={{ fontWeight: 800, color: "text.primary", textDecoration: "none" }}
          >
            {order.reference} · {order.supplierName}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {note}
            {order.totalCost === null ? "" : ` · ${formatPounds(order.totalCost)}`}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <Button
            size="small"
            variant="contained"
            component={RouterLink}
            to={action.to}
            aria-label={`${action.label}, ${order.reference}`}
          >
            {action.label}
          </Button>
          <Chip
            size="small"
            color={orderStatusColours[order.status]}
            label={orderStatusLabels[order.status]}
          />
        </Stack>
      </Stack>
    </Paper>
  );
}

function InvoiceCard({ invoice }: { readonly invoice: InvoiceSummaryView }): ReactElement {
  const label = invoice.checked ? "Mark as paid" : "Check it";

  return (
    <Paper variant="outlined" sx={{ p: 1.5 }}>
      <Stack spacing={1}>
        <Box>
          <Typography
            component={RouterLink}
            to={`/purchasing/invoices/${invoice.id}`}
            sx={{ fontWeight: 800, color: "text.primary", textDecoration: "none" }}
          >
            {invoice.invoiceNumber ?? "Number not entered"} · {invoice.supplierName}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {invoice.orderReference}
            {invoice.grossTotal === null ? "" : ` · ${formatPounds(invoice.grossTotal)}`}
            {invoice.dueOn === null ? "" : ` · due ${formatDate(invoice.dueOn)}`}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ alignItems: "center" }}>
          <Button
            size="small"
            variant="contained"
            component={RouterLink}
            to={`/purchasing/invoices/${invoice.id}`}
            aria-label={`${label}, ${invoice.invoiceNumber ?? "invoice"} from ${invoice.supplierName}`}
          >
            {label}
          </Button>
          {invoice.overdue && <Chip size="small" color="error" label="Overdue" />}
          {!invoice.checked && <Chip size="small" variant="outlined" label="Needs checking" />}
        </Stack>
      </Stack>
    </Paper>
  );
}

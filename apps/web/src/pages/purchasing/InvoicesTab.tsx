import {
  Chip,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import type { InvoiceSummaryView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { EmptyState, ErrorState, formatDate, LoadingRows } from "../../components/DataStates";
import { PhoneList, PhoneListItem } from "../../components/PhoneList";
import { usePhone } from "../../components/usePhone";
import { formatPounds } from "../../money";
import { paymentColours, paymentLabels } from "./invoice-format";

type Filter = "owed" | "overdue" | "paid" | "all";

const owedStatuses = ["Unpaid", "PartPaid", "Disputed"] as const;

const matches = (filter: Filter, invoice: InvoiceSummaryView): boolean => {
  switch (filter) {
    case "owed":
      return (owedStatuses as readonly string[]).includes(invoice.paymentStatus);
    case "overdue":
      return invoice.overdue;
    case "paid":
      return invoice.paymentStatus === "Paid";
    case "all":
      return true;
  }
};

/** What the business owes, and what has not been looked at yet, across every order. */
export function InvoicesTab(): ReactElement {
  const api = useApi();
  const phone = usePhone();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("owed");
  const load = useCallback(
    (signal: AbortSignal) => api.listInvoices({ search: search.trim() }, signal),
    [api, search],
  );
  const invoices = useResource(load);
  const shown = (invoices.data ?? []).filter((invoice) => matches(filter, invoice));

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={2} useFlexGap>
        <ToggleButtonGroup
          exclusive
          size="small"
          value={filter}
          onChange={(_event, next: Filter | null) => {
            if (next !== null) setFilter(next);
          }}
          aria-label="Which invoices to show"
        >
          <ToggleButton value="owed">Still to pay</ToggleButton>
          <ToggleButton value="overdue">Overdue</ToggleButton>
          <ToggleButton value="paid">Paid</ToggleButton>
          <ToggleButton value="all">All</ToggleButton>
        </ToggleButtonGroup>
        <TextField
          size="small"
          label="Find an invoice, order or supplier"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          sx={{ minWidth: { sm: 280 } }}
        />
      </Stack>
      <Typography color="text.secondary">
        Add an invoice from the order it belongs to. StockControl keeps the document and checks it
        against what was ordered and received; it never pays anything.
      </Typography>

      {invoices.status === "loading" && invoices.data === undefined && (
        <LoadingRows rows={4} label="Loading invoices" />
      )}
      {invoices.status === "error" && invoices.error !== undefined && (
        <ErrorState error={invoices.error} onRetry={invoices.reload} />
      )}
      {invoices.data !== undefined && shown.length === 0 && (
        <EmptyState
          title={filter === "owed" ? "No invoices waiting to be paid" : "No invoices here"}
          description="Open an order and choose Add an invoice."
        />
      )}
      {shown.length > 0 &&
        (phone ? (
          <Paper variant="outlined">
            <PhoneList label="Supplier invoices">
              {shown.map((invoice) => (
                <PhoneListItem key={invoice.id}>
                  <Stack
                    component={RouterLink}
                    to={`/purchasing/invoices/${invoice.id}`}
                    spacing={0.5}
                    sx={{ p: 2, color: "inherit", textDecoration: "none" }}
                  >
                    <Typography sx={{ fontWeight: 700 }}>
                      {invoice.invoiceNumber ?? "Number not entered"} · {invoice.supplierName}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {invoice.orderReference}
                      {invoice.dueOn === null ? "" : ` · due ${formatDate(invoice.dueOn)}`}
                      {invoice.grossTotal === null ? "" : ` · ${formatPounds(invoice.grossTotal)}`}
                    </Typography>
                    <Stack direction="row" spacing={0.5}>
                      <Chip
                        size="small"
                        color={paymentColours[invoice.paymentStatus]}
                        label={paymentLabels[invoice.paymentStatus]}
                      />
                      {invoice.overdue && <Chip size="small" color="error" label="Overdue" />}
                      {!invoice.checked && (
                        <Chip size="small" variant="outlined" label="Unchecked" />
                      )}
                    </Stack>
                  </Stack>
                </PhoneListItem>
              ))}
            </PhoneList>
          </Paper>
        ) : (
          <TableContainer component={Paper} variant="outlined">
            <Table aria-label="Supplier invoices">
              <TableHead>
                <TableRow>
                  <TableCell>Invoice</TableCell>
                  <TableCell>Supplier</TableCell>
                  <TableCell>Order</TableCell>
                  <TableCell>Due</TableCell>
                  <TableCell align="right">Total</TableCell>
                  <TableCell>Status</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((invoice) => (
                  <TableRow key={invoice.id} hover>
                    <TableCell>
                      <Typography
                        component={RouterLink}
                        to={`/purchasing/invoices/${invoice.id}`}
                        sx={{ fontWeight: 700, color: "text.primary", textDecoration: "none" }}
                      >
                        {invoice.invoiceNumber ?? "Number not entered"}
                      </Typography>
                      {!invoice.checked && (
                        <Typography variant="caption" display="block" color="text.secondary">
                          {invoice.hasBeenRead ? "Read, waiting to be checked" : "Not read yet"}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>{invoice.supplierName}</TableCell>
                    <TableCell>
                      <Typography
                        component={RouterLink}
                        to={`/purchasing/orders/${invoice.purchaseOrderId}`}
                        color="inherit"
                      >
                        {invoice.orderReference}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      {invoice.dueOn === null ? "–" : formatDate(invoice.dueOn)}
                    </TableCell>
                    <TableCell align="right">
                      {invoice.grossTotal === null ? "–" : formatPounds(invoice.grossTotal)}
                    </TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5}>
                        <Chip
                          size="small"
                          color={paymentColours[invoice.paymentStatus]}
                          label={paymentLabels[invoice.paymentStatus]}
                        />
                        {invoice.overdue && <Chip size="small" color="error" label="Overdue" />}
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ))}
    </Stack>
  );
}

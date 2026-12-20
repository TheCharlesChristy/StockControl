import {
  Button,
  Chip,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import type { InvoiceSummaryView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { EmptyState, ErrorState, formatDate, LoadingRows } from "../../components/DataStates";
import {
  SearchField,
  SortHeader,
  SortSelect,
  useSort,
  type SortOption,
} from "../../components/ListControls";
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

const sortOptions: readonly SortOption<InvoiceSummaryView>[] = [
  { key: "invoice", label: "Invoice", value: (invoice) => invoice.invoiceNumber },
  { key: "supplier", label: "Supplier", value: (invoice) => invoice.supplierName },
  { key: "order", label: "Order", value: (invoice) => invoice.orderReference },
  { key: "due", label: "Due", value: (invoice) => invoice.dueOn },
  {
    key: "total",
    label: "Total",
    value: (invoice) => (invoice.grossTotal === null ? null : Number(invoice.grossTotal)),
  },
  { key: "status", label: "Status", value: (invoice) => invoice.paymentStatus },
];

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
  const invoices = useResource(load, {
    rememberAs: `purchasing:invoices:${search.trim()}`,
  });
  const sort = useSort(sortOptions, "due");
  const shown = sort.apply((invoices.data ?? []).filter((invoice) => matches(filter, invoice)));

  return (
    <Stack spacing={2}>
      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={2}
        alignItems={{ xs: "stretch", md: "center" }}
        useFlexGap
      >
        <SearchField
          label="Search invoices"
          placeholder="Invoice, order or supplier"
          value={search}
          onChange={setSearch}
        />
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
        {phone && <SortSelect sort={sort} />}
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
          title={
            search.trim() !== ""
              ? "No invoices matched that search"
              : filter === "owed"
                ? "No invoices waiting to be paid"
                : "No invoices here"
          }
          description={
            search.trim() !== ""
              ? "Try fewer words, or look under All."
              : "Open an order and choose Add an invoice."
          }
          action={
            search.trim() !== "" ? (
              <Button onClick={() => setSearch("")}>Clear search</Button>
            ) : undefined
          }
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
                        <Chip size="small" variant="outlined" label="Needs checking" />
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
                  <SortHeader sort={sort} column="invoice">
                    Invoice
                  </SortHeader>
                  <SortHeader sort={sort} column="supplier">
                    Supplier
                  </SortHeader>
                  <SortHeader sort={sort} column="order">
                    Order
                  </SortHeader>
                  <SortHeader sort={sort} column="due">
                    Due
                  </SortHeader>
                  <SortHeader sort={sort} column="total" align="right">
                    Total
                  </SortHeader>
                  <SortHeader sort={sort} column="status">
                    Status
                  </SortHeader>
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

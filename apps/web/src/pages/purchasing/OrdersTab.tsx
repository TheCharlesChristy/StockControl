import {
  Box,
  Button,
  Chip,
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
import type { PurchaseOrderStatus, PurchaseOrderSummaryView } from "@stockcontrol/contracts";
import { useCallback, useMemo, useState, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { EmptyState, ErrorState, formatDate, LoadingRows } from "../../components/DataStates";
import {
  FilterSelect,
  matchesSearch,
  SortHeader,
  SortSelect,
  useSort,
  type SortOption,
} from "../../components/ListControls";
import { PhoneList, PhoneListItem } from "../../components/PhoneList";
import { usePhone } from "../../components/usePhone";
import { formatPounds } from "../../money";
import { openOrderStatuses, orderStatusColours, orderStatusLabels } from "./order-format";
import { PageSearch } from "../../layout/PageChrome";

type Filter = "open" | "finished" | "all";

const matches = (filter: Filter, status: PurchaseOrderStatus): boolean =>
  filter === "all" || (filter === "open") === openOrderStatuses.includes(status);

const statusOrder: readonly PurchaseOrderStatus[] = [
  "Draft",
  "Sent",
  "PartReceived",
  "Received",
  "Cancelled",
];

const sortOptions: readonly SortOption<PurchaseOrderSummaryView>[] = [
  { key: "order", label: "Order", value: (order) => order.reference },
  { key: "supplier", label: "Supplier", value: (order) => order.supplierName },
  { key: "status", label: "Status", value: (order) => statusOrder.indexOf(order.status) },
  { key: "expected", label: "Expected", value: (order) => order.expectedOn },
  {
    key: "total",
    label: "Total",
    value: (order) => (order.totalCost === null ? null : Number(order.totalCost)),
  },
  { key: "raised", label: "Raised", value: (order) => order.createdAt },
];

function total(order: PurchaseOrderSummaryView): string {
  if (order.totalCost === null) return "No prices";

  return order.unpricedLines > 0
    ? `${formatPounds(order.totalCost)} + ${String(order.unpricedLines)} unpriced`
    : formatPounds(order.totalCost);
}

export function OrdersTab(): ReactElement {
  const api = useApi();
  const phone = usePhone();
  const load = useCallback((signal: AbortSignal) => api.listPurchaseOrders({}, signal), [api]);
  const orders = useResource(load, { rememberAs: "purchasing:orders" });
  const [filter, setFilter] = useState<Filter>("open");
  const [search, setSearch] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const sort = useSort(sortOptions, "raised", "desc");
  const suppliers = useMemo(
    () =>
      [...new Map((orders.data ?? []).map((order) => [order.supplierId, order.supplierName]))].sort(
        (a, b) => a[1].localeCompare(b[1]),
      ),
    [orders.data],
  );
  const shown = sort.apply(
    (orders.data ?? []).filter(
      (order) =>
        matches(filter, order.status) &&
        (supplierId === "" || order.supplierId === supplierId) &&
        matchesSearch(search, [order.reference, order.supplierName, order.createdByName]),
    ),
  );
  const supplierFilter =
    suppliers.length > 1 ? (
      <FilterSelect
        label="Supplier"
        allLabel="All suppliers"
        value={supplierId}
        onChange={setSupplierId}
        options={suppliers.map(([value, label]) => ({ value, label }))}
        grow={phone}
      />
    ) : undefined;
  const narrowed = search.trim() !== "" || supplierId !== "";

  return (
    <Stack spacing={2}>
      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={2}
        alignItems={{ xs: "stretch", md: "center" }}
        useFlexGap
      >
        <PageSearch
          label="Search orders"
          placeholder="Order, supplier or who raised it"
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
          aria-label="Which orders to show"
        >
          <ToggleButton value="open">Waiting for delivery</ToggleButton>
          <ToggleButton value="finished">Finished</ToggleButton>
          <ToggleButton value="all">All</ToggleButton>
        </ToggleButtonGroup>
        {phone ? (
          <Stack direction="row" spacing={1}>
            {supplierFilter}
            <SortSelect sort={sort} grow />
          </Stack>
        ) : (
          supplierFilter
        )}
      </Stack>

      {orders.status === "loading" && orders.data === undefined && (
        <LoadingRows rows={4} label="Loading orders" />
      )}
      {orders.status === "error" && orders.error !== undefined && (
        <ErrorState error={orders.error} onRetry={orders.reload} />
      )}
      {orders.data !== undefined && shown.length === 0 && (
        <EmptyState
          title={
            narrowed
              ? "No orders matched that search"
              : filter === "open"
                ? "No orders on their way"
                : "No orders here"
          }
          description={
            narrowed
              ? "Try fewer words, or look under All."
              : "Press New order, or use the Reorder tab to turn what is running low into draft orders."
          }
          action={
            narrowed ? (
              <Button
                onClick={() => {
                  setSearch("");
                  setSupplierId("");
                }}
              >
                Clear search
              </Button>
            ) : undefined
          }
        />
      )}
      {shown.length > 0 &&
        (phone ? (
          <Box>
            <PhoneList label="Purchase orders">
              {shown.map((order) => (
                <PhoneListItem key={order.id}>
                  <Box
                    component={RouterLink}
                    to={`/purchasing/orders/${order.id}`}
                    sx={{
                      display: "block",
                      px: 2,
                      py: 1.5,
                      color: "inherit",
                      textDecoration: "none",
                    }}
                  >
                    <Stack direction="row" justifyContent="space-between" spacing={1}>
                      <Typography sx={{ fontWeight: 800 }}>{order.reference}</Typography>
                      <Chip
                        size="small"
                        color={orderStatusColours[order.status]}
                        label={orderStatusLabels[order.status]}
                      />
                    </Stack>
                    <Typography variant="body2" color="text.secondary">
                      {order.supplierName} · {order.lineCount}{" "}
                      {order.lineCount === 1 ? "line" : "lines"} · {total(order)}
                    </Typography>
                  </Box>
                </PhoneListItem>
              ))}
            </PhoneList>
          </Box>
        ) : (
          <TableContainer>
            <Table aria-label="Purchase orders">
              <TableHead>
                <TableRow>
                  <SortHeader sort={sort} column="order">
                    Order
                  </SortHeader>
                  <SortHeader sort={sort} column="supplier">
                    Supplier
                  </SortHeader>
                  <SortHeader sort={sort} column="status">
                    Status
                  </SortHeader>
                  <SortHeader sort={sort} column="expected">
                    Expected
                  </SortHeader>
                  <TableCell align="right">Lines</TableCell>
                  <SortHeader sort={sort} column="total" align="right">
                    Total
                  </SortHeader>
                  <SortHeader sort={sort} column="raised">
                    Raised
                  </SortHeader>
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((order) => (
                  <TableRow key={order.id} hover>
                    <TableCell>
                      <Typography
                        component={RouterLink}
                        to={`/purchasing/orders/${order.id}`}
                        sx={{ fontWeight: 800, color: "primary.main", textDecoration: "none" }}
                      >
                        {order.reference}
                      </Typography>
                    </TableCell>
                    <TableCell>{order.supplierName}</TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        color={orderStatusColours[order.status]}
                        label={orderStatusLabels[order.status]}
                      />
                    </TableCell>
                    <TableCell>
                      {order.expectedOn === null ? "–" : formatDate(order.expectedOn)}
                    </TableCell>
                    <TableCell align="right">{order.lineCount}</TableCell>
                    <TableCell align="right">{total(order)}</TableCell>
                    <TableCell>
                      {formatDate(order.createdAt)} · {order.createdByName}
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

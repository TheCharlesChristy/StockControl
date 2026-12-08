import {
  Box,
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
import type { PurchaseOrderStatus, PurchaseOrderSummaryView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { EmptyState, ErrorState, formatDate, LoadingRows } from "../../components/DataStates";
import { PhoneList, PhoneListItem } from "../../components/PhoneList";
import { usePhone } from "../../components/usePhone";
import { formatPounds } from "../../money";
import { openOrderStatuses, orderStatusColours, orderStatusLabels } from "./order-format";

type Filter = "open" | "finished" | "all";

const matches = (filter: Filter, status: PurchaseOrderStatus): boolean =>
  filter === "all" || (filter === "open") === openOrderStatuses.includes(status);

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
  const orders = useResource(load);
  const [filter, setFilter] = useState<Filter>("open");
  const shown = (orders.data ?? []).filter((order) => matches(filter, order.status));

  return (
    <Stack spacing={2}>
      <ToggleButtonGroup
        exclusive
        size="small"
        value={filter}
        onChange={(_event, next: Filter | null) => {
          if (next !== null) setFilter(next);
        }}
        aria-label="Which orders to show"
      >
        <ToggleButton value="open">On their way</ToggleButton>
        <ToggleButton value="finished">Finished</ToggleButton>
        <ToggleButton value="all">All</ToggleButton>
      </ToggleButtonGroup>

      {orders.status === "loading" && orders.data === undefined && (
        <LoadingRows rows={4} label="Loading orders" />
      )}
      {orders.status === "error" && orders.error !== undefined && (
        <ErrorState error={orders.error} onRetry={orders.reload} />
      )}
      {orders.data !== undefined && shown.length === 0 && (
        <EmptyState
          title={filter === "open" ? "No orders on their way" : "No orders here"}
          description="Use the Reorder tab to turn what is running low into draft orders."
        />
      )}
      {shown.length > 0 &&
        (phone ? (
          <Paper variant="outlined">
            <PhoneList label="Purchase orders">
              {shown.map((order) => (
                <PhoneListItem key={order.id}>
                  <Box
                    component={RouterLink}
                    to={`/purchasing/orders/${order.id}`}
                    sx={{ display: "block", p: 1.75, color: "inherit", textDecoration: "none" }}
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
          </Paper>
        ) : (
          <TableContainer component={Paper} variant="outlined">
            <Table aria-label="Purchase orders">
              <TableHead>
                <TableRow>
                  <TableCell>Order</TableCell>
                  <TableCell>Supplier</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Expected</TableCell>
                  <TableCell align="right">Lines</TableCell>
                  <TableCell align="right">Total</TableCell>
                  <TableCell>Raised</TableCell>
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

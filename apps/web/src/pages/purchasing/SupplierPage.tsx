import AddRounded from "@mui/icons-material/AddRounded";
import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  IconButton,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import type { SupplierItemView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";
import { Link as RouterLink, useNavigate, useParams } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import {
  EmptyState,
  ErrorState,
  formatDate,
  formatQuantity,
  LoadingRows,
  PageHeader,
} from "../../components/DataStates";
import {
  matchesSearch,
  SearchField,
  SortHeader,
  useSort,
  type SortOption,
} from "../../components/ListControls";
import { formatPounds } from "../../money";
import { AddSupplierPartDialog } from "./AddSupplierPartDialog";
import { OrderLinesDialog } from "./OrderLinesDialog";
import { orderStatusColours, orderStatusLabels } from "./order-format";
import { SupplierDialog } from "./SupplierDialog";

const partSortOptions: readonly SortOption<SupplierItemView>[] = [
  { key: "part", label: "Part", value: (part) => part.itemName },
  { key: "code", label: "Their code", value: (part) => part.supplierReference },
  { key: "pack", label: "Pack", value: (part) => Number(part.packSize) },
  {
    key: "price",
    label: "Typical price",
    value: (part) => (part.unitPrice === null ? null : Number(part.unitPrice)),
  },
];

/** Below this a supplier's parts fit on one screen, so a search box would only be clutter. */
const SEARCH_PARTS_FROM = 6;

type Dialogs = "edit" | "addPart" | "order" | null;

export function SupplierPage(): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const { supplierId = "" } = useParams<{ supplierId: string }>();
  const loadSupplier = useCallback(
    (signal: AbortSignal) => api.getSupplier(supplierId, signal),
    [api, supplierId],
  );
  const loadOrders = useCallback(
    (signal: AbortSignal) => api.listPurchaseOrders({ supplierId }, signal),
    [api, supplierId],
  );
  const supplier = useResource(loadSupplier);
  const orders = useResource(loadOrders);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [editingPart, setEditingPart] = useState<SupplierItemView | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [partSearch, setPartSearch] = useState("");
  const partSort = useSort(partSortOptions, "part");

  const data = supplier.data;
  const parts = partSort.apply(
    (data?.items ?? []).filter((part) =>
      matchesSearch(partSearch, [part.itemName, part.itemReference, part.supplierReference]),
    ),
  );

  const toggleArchived = (): void => {
    if (data === undefined) return;
    void api
      .updateSupplier(data.id, { isActive: !data.isActive })
      .then(supplier.reload)
      .catch((caught: unknown) => setProblem(asApiError(caught).message));
  };

  const removePart = (part: SupplierItemView): void => {
    if (data === undefined) return;
    void api
      .removeSupplierItem(data.id, part.itemId)
      .then(supplier.reload)
      .catch((caught: unknown) => setProblem(asApiError(caught).message));
  };

  return (
    <Box>
      {supplier.status === "loading" && data === undefined && (
        <LoadingRows rows={5} label="Loading the supplier" />
      )}
      {supplier.status === "error" && supplier.error !== undefined && (
        <ErrorState error={supplier.error} onRetry={supplier.reload} />
      )}
      {data !== undefined && (
        <Stack spacing={3}>
          <PageHeader
            eyebrow="Supplier"
            title={data.name}
            description={
              [data.contactName, data.phone, data.email]
                .filter((value) => value !== null)
                .join(" · ") || "No contact details yet."
            }
            leading={
              <IconButton
                component={RouterLink}
                to="/purchasing?tab=suppliers"
                aria-label="Back to suppliers"
              >
                <ArrowBackRounded />
              </IconButton>
            }
            actions={
              <Stack direction="row" spacing={1}>
                <Button variant="outlined" onClick={() => setDialog("edit")}>
                  Edit details
                </Button>
                <Button
                  variant="contained"
                  onClick={() => setDialog("order")}
                  disabled={!data.isActive || data.items.length === 0}
                >
                  New order
                </Button>
              </Stack>
            }
          />

          {!data.isActive && (
            <Alert severity="warning" action={<Button onClick={toggleArchived}>Restore</Button>}>
              This supplier is archived. It is left out of suggested orders until you restore it.
            </Alert>
          )}
          {data.notes !== null && (
            <Paper variant="outlined" sx={{ p: 2.5 }}>
              <Typography sx={{ whiteSpace: "pre-wrap" }}>{data.notes}</Typography>
            </Paper>
          )}
          {problem !== null && (
            <Alert severity="error" role="alert" onClose={() => setProblem(null)}>
              {problem}
            </Alert>
          )}

          <Paper variant="outlined">
            <Stack
              direction="row"
              alignItems="center"
              justifyContent="space-between"
              sx={{ px: 2.5, py: 2 }}
            >
              <Typography variant="h3" component="h2">
                What they sell
              </Typography>
              <Button
                startIcon={<AddRounded />}
                onClick={() => {
                  setEditingPart(undefined);
                  setDialog("addPart");
                }}
              >
                Add a part
              </Button>
            </Stack>
            {data.items.length === 0 ? (
              <Box sx={{ px: 2.5, pb: 3 }}>
                <Typography color="text.secondary">
                  No parts yet. Add the parts you buy from them, with the pack size and a typical
                  price, so low stock can turn into an order.
                </Typography>
              </Box>
            ) : (
              <>
                {data.items.length >= SEARCH_PARTS_FROM && (
                  <Box sx={{ px: 2.5, pb: 2, display: "flex" }}>
                    <SearchField
                      label="Search their parts"
                      placeholder="Part, reference or their code"
                      value={partSearch}
                      onChange={setPartSearch}
                    />
                  </Box>
                )}
                {parts.length === 0 && (
                  <Box sx={{ px: 2.5, pb: 3 }}>
                    <Typography color="text.secondary">
                      No parts matched that search.{" "}
                      <Button size="small" onClick={() => setPartSearch("")}>
                        Clear search
                      </Button>
                    </Typography>
                  </Box>
                )}
                <TableContainer>
                  <Table size="small" aria-label={`Parts sold by ${data.name}`}>
                    <TableHead>
                      <TableRow>
                        <SortHeader sort={partSort} column="part">
                          Part
                        </SortHeader>
                        <SortHeader sort={partSort} column="code">
                          Their code
                        </SortHeader>
                        <SortHeader sort={partSort} column="pack" align="right">
                          Pack
                        </SortHeader>
                        <SortHeader sort={partSort} column="price" align="right">
                          Typical price
                        </SortHeader>
                        <TableCell align="right" />
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {parts.map((part) => (
                        <TableRow key={part.itemId}>
                          <TableCell>
                            <Typography
                              component={RouterLink}
                              to={`/inventory/${part.itemId}`}
                              sx={{
                                fontWeight: 700,
                                color: "text.primary",
                                textDecoration: "none",
                              }}
                            >
                              {part.itemName}
                            </Typography>
                            <Typography variant="caption" display="block" color="text.secondary">
                              {part.itemReference}
                            </Typography>
                          </TableCell>
                          <TableCell>{part.supplierReference ?? "–"}</TableCell>
                          <TableCell align="right">{formatQuantity(part.packSize)}</TableCell>
                          <TableCell align="right">
                            {part.unitPrice === null ? "–" : formatPounds(part.unitPrice)}
                          </TableCell>
                          <TableCell align="right">
                            <Button
                              size="small"
                              onClick={() => {
                                setEditingPart(part);
                                setDialog("addPart");
                              }}
                            >
                              Edit
                            </Button>
                            <Button size="small" color="error" onClick={() => removePart(part)}>
                              Remove
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </>
            )}
          </Paper>

          <Paper variant="outlined">
            <Typography variant="h3" component="h2" sx={{ px: 2.5, py: 2 }}>
              Orders
            </Typography>
            {orders.status === "loading" && orders.data === undefined && (
              <LoadingRows rows={2} label="Loading orders" />
            )}
            {orders.status === "error" && orders.error !== undefined && (
              <ErrorState error={orders.error} onRetry={orders.reload} />
            )}
            {orders.data !== undefined && orders.data.length === 0 && (
              <EmptyState
                title="No orders yet"
                description="Orders to this supplier will be listed here."
              />
            )}
            {orders.data !== undefined && orders.data.length > 0 && (
              <Stack divider={<Box sx={{ borderTop: 1, borderColor: "divider" }} />}>
                {orders.data.map((order) => (
                  <Stack
                    key={order.id}
                    direction="row"
                    spacing={1.5}
                    alignItems="center"
                    sx={{ px: 2.5, py: 1.5 }}
                  >
                    <Typography
                      component={RouterLink}
                      to={`/purchasing/orders/${order.id}`}
                      sx={{ fontWeight: 800, color: "primary.main", textDecoration: "none" }}
                    >
                      {order.reference}
                    </Typography>
                    <Chip
                      size="small"
                      color={orderStatusColours[order.status]}
                      label={orderStatusLabels[order.status]}
                    />
                    <Typography color="text.secondary" sx={{ flex: 1 }}>
                      {formatDate(order.createdAt)}
                    </Typography>
                    <Typography>
                      {order.totalCost === null ? "No prices" : formatPounds(order.totalCost)}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
            )}
          </Paper>

          {data.isActive && (
            <Box>
              <Button color="error" onClick={toggleArchived}>
                Archive this supplier
              </Button>
            </Box>
          )}
        </Stack>
      )}

      {dialog === "edit" && data !== undefined && (
        <SupplierDialog
          supplier={data}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            supplier.reload();
          }}
        />
      )}
      {dialog === "addPart" && data !== undefined && (
        <AddSupplierPartDialog
          supplier={data}
          part={editingPart}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            supplier.reload();
          }}
        />
      )}
      {dialog === "order" && data !== undefined && (
        <OrderLinesDialog
          supplier={data}
          onClose={() => setDialog(null)}
          onSaved={(order) => {
            setDialog(null);
            void navigate(`/purchasing/orders/${order.id}`);
          }}
        />
      )}
    </Box>
  );
}

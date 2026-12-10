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
import type { SupplierItemView, SupplierPackView } from "@stockcontrol/contracts";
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
  SortSelect,
  useSort,
  type SortOption,
} from "../../components/ListControls";
import { usePhone } from "../../components/usePhone";
import { formatPounds } from "../../money";
import { OrderLinesDialog } from "./OrderLinesDialog";
import { orderStatusColours, orderStatusLabels } from "./order-format";
import { PackDialog } from "./PackDialog";
import { SupplierDialog } from "./SupplierDialog";

const partSortOptions: readonly SortOption<SupplierItemView>[] = [
  { key: "part", label: "Part", value: (part) => part.itemName },
  {
    key: "code",
    label: "Their code",
    value: (part) =>
      part.packs.find((pack) => pack.supplierReference !== null)?.supplierReference ?? null,
  },
  {
    key: "pack",
    label: "Smallest pack",
    value: (part) => (part.packs[0] === undefined ? null : Number(part.packs[0].packSize)),
  },
  {
    key: "price",
    label: "Best price each",
    value: (part) => (part.bestEachPrice === null ? null : Number(part.bestEachPrice)),
  },
];

const SEARCH_PARTS_FROM = 6;

type Dialogs = "edit" | "pack" | "order" | null;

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
  const phone = usePhone();
  /** Which part a pack dialog is for: none means "Add a part"; with a pack it is an edit. */
  const [packTarget, setPackTarget] = useState<{
    readonly part?: SupplierItemView;
    readonly pack?: SupplierPackView;
  }>({});
  const [problem, setProblem] = useState<string | null>(null);

  const [partSearch, setPartSearch] = useState("");
  const partSort = useSort(partSortOptions, "part");

  const data = supplier.data;
  const parts = partSort.apply(
    (data?.items ?? []).filter((part) =>
      matchesSearch(partSearch, [
        part.itemName,
        part.itemReference,
        ...part.packs.map((pack) => pack.supplierReference),
      ]),
    ),
  );

  const toggleArchived = (): void => {
    if (data === undefined) return;
    void api
      .updateSupplier(data.id, { isActive: !data.isActive })
      .then(supplier.reload)
      .catch((caught: unknown) => setProblem(asApiError(caught).message));
  };

  const removePack = (pack: SupplierPackView): void => {
    if (data === undefined) return;
    void api
      .removeSupplierPack(data.id, pack.id)
      .then(supplier.reload)
      .catch((caught: unknown) => setProblem(asApiError(caught).message));
  };

  const openPack = (target: { part?: SupplierItemView; pack?: SupplierPackView }): void => {
    setPackTarget(target);
    setDialog("pack");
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
              <Button startIcon={<AddRounded />} onClick={() => openPack({})}>
                Add a part
              </Button>
            </Stack>
            {(data.items.length >= SEARCH_PARTS_FROM || partSearch !== "") && (
              <Box sx={{ px: 2.5, pb: 2, display: "flex" }}>
                <SearchField
                  label="Search their parts"
                  placeholder="Part, reference or their code"
                  value={partSearch}
                  onChange={setPartSearch}
                />
              </Box>
            )}
            {phone && data.items.length > 1 && (
              <Box sx={{ px: 2.5, pb: 2 }}>
                <SortSelect sort={partSort} />
              </Box>
            )}
            {data.items.length === 0 ? (
              <Box sx={{ px: 2.5, pb: 3 }}>
                <Typography color="text.secondary">
                  No parts yet. Add the parts you buy from them, with each pack they come in and its
                  price, so low stock can turn into an order.
                </Typography>
              </Box>
            ) : parts.length === 0 ? (
              <Box sx={{ px: 2.5, pb: 3 }}>
                <Typography color="text.secondary">
                  No parts matched that search.{" "}
                  <Button size="small" onClick={() => setPartSearch("")}>
                    Clear search
                  </Button>
                </Typography>
              </Box>
            ) : phone ? (
              <Stack divider={<Box sx={{ borderTop: 1, borderColor: "divider" }} />}>
                {parts.map((part) => (
                  <Box key={part.itemId} sx={{ px: 2, py: 1.5 }}>
                    <Typography
                      component={RouterLink}
                      to={`/inventory/${part.itemId}`}
                      sx={{ fontWeight: 700, color: "text.primary", textDecoration: "none" }}
                    >
                      {part.itemName}
                    </Typography>
                    <Typography variant="caption" display="block" color="text.secondary">
                      {part.itemReference}
                      {part.bestEachPrice !== null &&
                        ` · from ${formatPounds(part.bestEachPrice)} each`}
                    </Typography>
                    {part.packs.map((pack) => (
                      <Stack
                        key={pack.id}
                        direction="row"
                        alignItems="center"
                        spacing={1}
                        sx={{ py: 0.75 }}
                      >
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography>
                            {pack.label}
                            {" · "}
                            {pack.packPrice === null ? "no price" : formatPounds(pack.packPrice)}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {pack.eachPrice !== null && `${formatPounds(pack.eachPrice)} each`}
                            {pack.eachPrice !== null && pack.supplierReference !== null && " · "}
                            {pack.supplierReference !== null && `code ${pack.supplierReference}`}
                          </Typography>
                        </Box>
                        <Button size="small" onClick={() => openPack({ part, pack })}>
                          Edit
                        </Button>
                        <Button size="small" color="error" onClick={() => removePack(pack)}>
                          Remove
                        </Button>
                      </Stack>
                    ))}
                    <Button
                      size="small"
                      startIcon={<AddRounded />}
                      onClick={() => openPack({ part })}
                    >
                      Add a pack
                    </Button>
                  </Box>
                ))}
              </Stack>
            ) : (
              <TableContainer>
                <Table size="small" aria-label={`Parts sold by ${data.name}`}>
                  <TableHead>
                    <TableRow>
                      <SortHeader sort={partSort} column="part">
                        Part and pack
                      </SortHeader>
                      <SortHeader sort={partSort} column="code">
                        Their code
                      </SortHeader>
                      <SortHeader sort={partSort} column="pack" align="right">
                        Contains
                      </SortHeader>
                      <TableCell align="right">Pack price</TableCell>
                      <SortHeader sort={partSort} column="price" align="right">
                        Each
                      </SortHeader>
                      <TableCell align="right" />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {parts.flatMap((part) => [
                      <TableRow key={part.itemId} sx={{ bgcolor: "action.hover" }}>
                        <TableCell colSpan={5}>
                          <Typography
                            component={RouterLink}
                            to={`/inventory/${part.itemId}`}
                            sx={{ fontWeight: 700, color: "text.primary", textDecoration: "none" }}
                          >
                            {part.itemName}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                            {part.itemReference} · {part.packs.length}{" "}
                            {part.packs.length === 1 ? "pack" : "packs"}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">
                          <Button
                            size="small"
                            startIcon={<AddRounded />}
                            onClick={() => openPack({ part })}
                          >
                            Add a pack
                          </Button>
                        </TableCell>
                      </TableRow>,
                      ...part.packs.map((pack) => (
                        <TableRow key={pack.id}>
                          <TableCell sx={{ pl: 4 }}>{pack.label}</TableCell>
                          <TableCell>{pack.supplierReference ?? "–"}</TableCell>
                          <TableCell align="right">
                            {formatQuantity(pack.packSize)}
                            {part.unit !== "ea" && ` ${part.unit}`}
                          </TableCell>
                          <TableCell align="right">
                            {pack.packPrice === null ? "–" : formatPounds(pack.packPrice)}
                          </TableCell>
                          <TableCell
                            align="right"
                            sx={
                              pack.eachPrice !== null && pack.eachPrice === part.bestEachPrice
                                ? { color: "success.main", fontWeight: 700 }
                                : undefined
                            }
                          >
                            {pack.eachPrice === null ? "–" : formatPounds(pack.eachPrice)}
                          </TableCell>
                          <TableCell align="right">
                            <Button size="small" onClick={() => openPack({ part, pack })}>
                              Edit
                            </Button>
                            <Button size="small" color="error" onClick={() => removePack(pack)}>
                              Remove
                            </Button>
                          </TableCell>
                        </TableRow>
                      )),
                    ])}
                  </TableBody>
                </Table>
              </TableContainer>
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
      {dialog === "pack" && data !== undefined && (
        <PackDialog
          supplierId={data.id}
          taken={new Set(data.items.map((item) => item.itemId))}
          part={packTarget.part}
          pack={packTarget.pack}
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

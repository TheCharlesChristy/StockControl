import {
  Alert,
  Box,
  Button,
  Checkbox,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import type { CreatePurchaseOrderRequest, OrderSuggestionLineView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";

import type { ApiError } from "../../api/ApiClient";
import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { EmptyState, ErrorState, formatQuantity, LoadingRows } from "../../components/DataStates";
import { decimalInputSlotProps, decimalText } from "../../components/decimal-input";
import {
  FilterSelect,
  matchesSearch,
  SearchField,
  SortHeader,
  SortSelect,
  useSort,
  type SortOption,
} from "../../components/ListControls";
import { PhoneList, PhoneListItem } from "../../components/PhoneList";
import { usePhone } from "../../components/usePhone";
import { formatPounds } from "../../money";

const sortOptions: readonly SortOption<OrderSuggestionLineView>[] = [
  { key: "part", label: "Part", value: (line) => line.itemName },
  { key: "have", label: "Have", value: (line) => Number(line.available) },
  { key: "onOrder", label: "On order", value: (line) => Number(line.onOrder) },
  {
    key: "order",
    label: "Amount to order",
    value: (line) => Number(line.quantity),
    startDirection: "desc",
  },
  {
    key: "price",
    label: "Price",
    value: (line) => (line.unitPrice === null ? null : Number(line.unitPrice)),
  },
];

/** The supplier filter's value for parts that nobody sells yet. */
const NOBODY = "nobody";

/**
 * What is low, grouped by who sells it, with one button that turns the ticked
 * lines into a draft order per supplier. Nothing is sent anywhere: drafts are
 * for the office to check, download and send from its own email.
 */
export function ReorderTab(): ReactElement {
  const api = useApi();
  const phone = usePhone();
  const navigate = useNavigate();
  const load = useCallback((signal: AbortSignal) => api.getOrderSuggestions(signal), [api]);
  const suggestions = useResource(load);
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [search, setSearch] = useState("");
  const [supplier, setSupplier] = useState("");
  const sort = useSort(sortOptions, "part");

  const everyGroup = suggestions.data?.groups ?? [];
  /*
   * The search and supplier filter only decide what is on screen. Ticks and typed
   * quantities are kept for every line, so a part hidden by the filter is still
   * ordered if it was ticked, and the note under the button says how many.
   */
  const groups = everyGroup
    .filter((group) => supplier === "" || (group.supplierId ?? NOBODY) === supplier)
    .map((group) => ({
      ...group,
      lines: sort.apply(
        group.lines.filter((line) =>
          matchesSearch(search, [line.itemName, line.itemReference, group.supplierName]),
        ),
      ),
    }))
    .filter((group) => group.lines.length > 0);
  const supplierFilter =
    everyGroup.length > 1 ? (
      <FilterSelect
        label="Supplier"
        allLabel="All suppliers"
        value={supplier}
        onChange={setSupplier}
        options={everyGroup.map((group) => ({
          value: group.supplierId ?? NOBODY,
          label: group.supplierName ?? "No supplier set",
        }))}
        grow={phone}
      />
    ) : undefined;
  const narrowed = search.trim() !== "" || supplier !== "";
  const visible = new Set(groups.flatMap((group) => group.lines.map((line) => line.itemId)));
  const orders: CreatePurchaseOrderRequest[] = everyGroup.flatMap((group) => {
    if (group.supplierId === null) return [];

    const lines = group.lines
      .filter((line) => !unticked.has(line.itemId))
      .map((line) => ({
        itemId: line.itemId,
        quantity: (typed[line.itemId] ?? line.quantity).trim().replace(",", "."),
      }))
      .filter((line) => line.quantity.length > 0);

    return lines.length === 0 ? [] : [{ supplierId: group.supplierId, lines }];
  });

  const hiddenTicked = everyGroup
    .filter((group) => group.supplierId !== null)
    .flatMap((group) => group.lines)
    .filter((line) => !unticked.has(line.itemId) && !visible.has(line.itemId)).length;

  const create = (): void => {
    setCreating(true);
    setError(null);

    void api
      .createPurchaseOrders(orders)
      .then((made) => {
        const [only] = made;
        void navigate(
          made.length === 1 && only !== undefined
            ? `/purchasing/orders/${only.id}`
            : "/purchasing?tab=orders",
        );
      })
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setCreating(false));
  };

  if (suggestions.status === "loading" && suggestions.data === undefined) {
    return <LoadingRows rows={4} label="Working out what to order" />;
  }

  if (suggestions.status === "error" && suggestions.error !== undefined) {
    return <ErrorState error={suggestions.error} onRetry={suggestions.reload} />;
  }

  if (everyGroup.length === 0) {
    return (
      <EmptyState
        title="Nothing needs ordering"
        description="Every part with a low-stock minimum is at or above it, or is already on an order that will bring it back up."
      />
    );
  }

  return (
    <Stack spacing={2.5}>
      <Typography color="text.secondary">
        The quantity fills the gap to each part&apos;s low-stock minimum, less anything already on
        order, rounded up to whole packs. Untick a part to leave it off, or type a different
        quantity.
      </Typography>
      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={2}
        alignItems={{ xs: "stretch", md: "center" }}
        useFlexGap
      >
        <SearchField
          label="Search parts"
          placeholder="Part name, code or reference"
          value={search}
          onChange={setSearch}
        />
        {phone ? (
          <Stack direction="row" spacing={1}>
            {supplierFilter}
            <SortSelect sort={sort} grow />
          </Stack>
        ) : (
          supplierFilter
        )}
      </Stack>
      {error !== null && (
        <Alert severity="error" role="alert">
          {error.message}
        </Alert>
      )}
      {groups.length === 0 && (
        <EmptyState
          title="No parts matched that search"
          description="Try fewer words, or choose all suppliers."
          action={
            narrowed ? (
              <Button
                onClick={() => {
                  setSearch("");
                  setSupplier("");
                }}
              >
                Clear search
              </Button>
            ) : undefined
          }
        />
      )}
      {groups.map((group) => (
        <Paper
          key={group.supplierId ?? "nobody"}
          variant="outlined"
          aria-label={group.supplierName ?? "No supplier set"}
        >
          <Stack
            direction="row"
            alignItems="center"
            justifyContent="space-between"
            sx={{ px: 2.5, py: 1.75 }}
          >
            <Typography variant="h3" component="h2">
              {group.supplierName ?? "No supplier set"}
            </Typography>
            <Typography color="text.secondary">
              {group.lines.length} {group.lines.length === 1 ? "line" : "lines"}
            </Typography>
          </Stack>
          {group.supplierId === null && (
            <Alert severity="info" sx={{ mx: 2.5, mb: 2 }}>
              No active supplier sells these yet. Add each one to a supplier&apos;s parts list and
              it will appear under that supplier.{" "}
              <Button component={RouterLink} to="/purchasing?tab=suppliers" size="small">
                Go to suppliers
              </Button>
            </Alert>
          )}
          {phone ? (
            <PhoneList label={`${group.supplierName ?? "Unsupplied"} parts to order`}>
              {group.lines.map((line) => (
                <PhoneListItem key={line.itemId}>
                  <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ p: 1.5 }}>
                    {group.supplierId !== null && (
                      <Checkbox
                        checked={!unticked.has(line.itemId)}
                        onChange={(event) =>
                          setUnticked((current) => {
                            const next = new Set(current);
                            if (event.target.checked) next.delete(line.itemId);
                            else next.add(line.itemId);
                            return next;
                          })
                        }
                        slotProps={{ input: { "aria-label": `Order ${line.itemName}` } }}
                        sx={{ p: 1, mt: -0.5 }}
                      />
                    )}
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 700 }}>{line.itemName}</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {line.itemReference} · have {formatQuantity(line.available)} of{" "}
                        {formatQuantity(line.level)}
                        {Number(line.onOrder) > 0 && ` · ${formatQuantity(line.onOrder)} on order`}
                        {line.unitPrice !== null && ` · ${formatPounds(line.unitPrice)} each`}
                      </Typography>
                    </Box>
                    {group.supplierId === null ? (
                      <Typography sx={{ fontWeight: 700 }}>
                        {formatQuantity(line.quantity)}
                      </Typography>
                    ) : (
                      <TextField
                        size="small"
                        label="Order"
                        value={typed[line.itemId] ?? formatQuantity(line.quantity)}
                        onChange={(event) =>
                          setTyped((current) => ({
                            ...current,
                            [line.itemId]: decimalText(event.target.value),
                          }))
                        }
                        disabled={unticked.has(line.itemId)}
                        slotProps={{
                          ...decimalInputSlotProps,
                          htmlInput: {
                            ...decimalInputSlotProps.htmlInput,
                            "aria-label": `Quantity of ${line.itemName}`,
                          },
                        }}
                        sx={{ width: 96 }}
                      />
                    )}
                  </Stack>
                </PhoneListItem>
              ))}
            </PhoneList>
          ) : (
            <TableContainer>
              <Table
                size="small"
                aria-label={`${group.supplierName ?? "Unsupplied"} parts to order`}
              >
                <TableHead>
                  <TableRow>
                    {group.supplierId !== null && <TableCell padding="checkbox" />}
                    <SortHeader sort={sort} column="part">
                      Part
                    </SortHeader>
                    <SortHeader sort={sort} column="have" align="right">
                      Have
                    </SortHeader>
                    <TableCell align="right">Level</TableCell>
                    <SortHeader sort={sort} column="onOrder" align="right">
                      On order
                    </SortHeader>
                    <SortHeader sort={sort} column="order" align="right">
                      Order
                    </SortHeader>
                    <SortHeader sort={sort} column="price" align="right">
                      Price
                    </SortHeader>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {group.lines.map((line) => (
                    <TableRow key={line.itemId}>
                      {group.supplierId !== null && (
                        <TableCell padding="checkbox">
                          <Checkbox
                            checked={!unticked.has(line.itemId)}
                            onChange={(event) =>
                              setUnticked((current) => {
                                const next = new Set(current);
                                if (event.target.checked) next.delete(line.itemId);
                                else next.add(line.itemId);
                                return next;
                              })
                            }
                            slotProps={{ input: { "aria-label": `Order ${line.itemName}` } }}
                          />
                        </TableCell>
                      )}
                      <TableCell>
                        <Typography
                          component={RouterLink}
                          to={`/inventory/${line.itemId}`}
                          sx={{ fontWeight: 700, color: "text.primary", textDecoration: "none" }}
                        >
                          {line.itemName}
                        </Typography>
                        <Typography variant="caption" display="block" color="text.secondary">
                          {line.itemReference}
                          {Number(line.packSize) !== 1 &&
                            ` · packs of ${formatQuantity(line.packSize)}`}
                        </Typography>
                      </TableCell>
                      <TableCell align="right">{formatQuantity(line.available)}</TableCell>
                      <TableCell align="right">{formatQuantity(line.level)}</TableCell>
                      <TableCell align="right">
                        {Number(line.onOrder) > 0 ? formatQuantity(line.onOrder) : "–"}
                      </TableCell>
                      <TableCell align="right">
                        {group.supplierId === null ? (
                          formatQuantity(line.quantity)
                        ) : (
                          <TextField
                            size="small"
                            value={typed[line.itemId] ?? formatQuantity(line.quantity)}
                            onChange={(event) =>
                              setTyped((current) => ({
                                ...current,
                                [line.itemId]: decimalText(event.target.value),
                              }))
                            }
                            disabled={unticked.has(line.itemId)}
                            slotProps={{
                              ...decimalInputSlotProps,
                              htmlInput: {
                                ...decimalInputSlotProps.htmlInput,
                                "aria-label": `Quantity of ${line.itemName}`,
                              },
                            }}
                            sx={{ width: 90 }}
                          />
                        )}
                      </TableCell>
                      <TableCell align="right">
                        {line.unitPrice === null ? "–" : formatPounds(line.unitPrice)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Paper>
      ))}
      <Box>
        {hiddenTicked > 0 && (
          <Typography color="text.secondary" sx={{ mb: 1 }} role="status">
            {hiddenTicked} ticked {hiddenTicked === 1 ? "part is" : "parts are"} hidden by your
            search and will still be ordered.
          </Typography>
        )}
        <Button
          variant="contained"
          size="large"
          onClick={create}
          disabled={creating || orders.length === 0}
        >
          {creating
            ? "Creating…"
            : orders.length === 0
              ? "Nothing ticked"
              : `Create ${String(orders.length)} draft ${orders.length === 1 ? "order" : "orders"}`}
        </Button>
      </Box>
    </Stack>
  );
}

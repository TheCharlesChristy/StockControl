import AddRounded from "@mui/icons-material/AddRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type {
  CreatePurchaseOrderRequest,
  OrderOptionKind,
  OrderOptionView,
  OrderSuggestionLineView,
  PackChoiceView,
} from "@stockcontrol/contracts";
import { describeOrderOption } from "@stockcontrol/contracts";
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
  SortSelect,
  useSort,
  type SortOption,
} from "../../components/ListControls";
import { formatPounds } from "../../money";
import { previewCost } from "./pack-money";
import { PageSearch } from "../../layout/PageChrome";

/** What a person has chosen for one low part: one supplier, and one or more packs from it. */
interface Choice {
  readonly supplierId: string;
  readonly lines: readonly { readonly packId: string; readonly packs: string }[];
}

const kindLabels: Readonly<Record<OrderOptionKind, string>> = {
  cheapest: "Cheapest",
  onePackType: "One pack type only",
  bestEach: "Best price each",
  otherSupplier: "Another supplier",
};

const choiceOf = (option: OrderOptionView): Choice => ({
  supplierId: option.supplierId,
  /* "6.000" is how the API says it; a box shows "6", and the cost preview needs a whole number. */
  lines: option.lines.map((line) => ({ packId: line.packId, packs: formatQuantity(line.packs) })),
});

const sameAs = (choice: Choice, option: OrderOptionView): boolean =>
  choice.supplierId === option.supplierId &&
  choice.lines.length === option.lines.length &&
  choice.lines.every((line) =>
    option.lines.some(
      (candidate) =>
        candidate.packId === line.packId && Number(candidate.packs) === Number(line.packs),
    ),
  );

const optionCost = (option: OrderOptionView): string =>
  option.cost === null ? "no price" : formatPounds(option.cost);

const sortOptions: readonly SortOption<OrderSuggestionLineView>[] = [
  { key: "part", label: "Part", value: (line) => line.itemName },
  { key: "have", label: "Have", value: (line) => Number(line.available) },
  { key: "onOrder", label: "Already ordered", value: (line) => Number(line.onOrder) },
  {
    key: "order",
    label: "Amount short",
    value: (line) => Number(line.short),
    startDirection: "desc",
  },
  {
    key: "price",
    label: "Best price each",
    value: (line) => {
      const prices = line.packs.flatMap((pack) =>
        pack.eachPrice === null ? [] : [Number(pack.eachPrice)],
      );
      return prices.length === 0 ? null : Math.min(...prices);
    },
  },
];

const NOBODY = "nobody";

/**
 * What is low, with the cheapest way to buy each part recommended and other
 * ways beside it. Nothing is chosen for you: a line only goes on a draft after
 * "Use this" (or "Use all recommendations"), and you can then change the packs
 * and numbers by hand. Nothing is sent anywhere; drafts are for the office to
 * check, download and send from its own email.
 */
export function ReorderTab(): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const load = useCallback((signal: AbortSignal) => api.getOrderSuggestions(signal), [api]);
  const suggestions = useResource(load, { rememberAs: "purchasing:reorder" });
  const [chosen, setChosen] = useState<Readonly<Record<string, Choice>>>({});
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const [search, setSearch] = useState("");
  const [supplier, setSupplier] = useState("");
  const sort = useSort(sortOptions, "part");

  const everyGroup = suggestions.data?.groups ?? [];
  const lines = everyGroup.flatMap((group) => group.lines);
  const groups = everyGroup
    .filter((group) => supplier === "" || (group.supplierId ?? NOBODY) === supplier)
    .map((group) => ({
      ...group,
      lines: sort.apply(
        group.lines.filter((line) =>
          matchesSearch(search, [
            line.itemName,
            line.itemReference,
            group.supplierName,
            ...line.packs.flatMap((pack) => [pack.supplierName, pack.supplierReference]),
          ]),
        ),
      ),
    }))
    .filter((group) => group.lines.length > 0);
  const visible = new Set(groups.flatMap((group) => group.lines.map((line) => line.itemId)));
  let hiddenChosen = 0;

  const choose = (itemId: string, choice: Choice | undefined): void =>
    setChosen((current) => {
      const next = { ...current };

      if (choice === undefined) Reflect.deleteProperty(next, itemId);
      else next[itemId] = choice;

      return next;
    });

  const useAll = (): void =>
    setChosen(
      Object.fromEntries(
        lines.flatMap((line) => {
          const [best] = line.options;

          return best === undefined ? [] : [[line.itemId, choiceOf(best)]];
        }),
      ),
    );

  /* Each supplier's chosen lines become one draft, whichever group a line was listed under. */
  const bySupplier = new Map<string, { packId: string; packs: string }[]>();

  for (const line of lines) {
    const choice = chosen[line.itemId];

    if (choice === undefined) continue;

    const made = choice.lines
      .map((entry) => ({ packId: entry.packId, packs: entry.packs.trim().replace(",", ".") }))
      .filter((entry) => entry.packs.length > 0 && Number(entry.packs) > 0);

    if (made.length > 0) {
      if (!visible.has(line.itemId)) hiddenChosen += 1;
      bySupplier.set(choice.supplierId, [...(bySupplier.get(choice.supplierId) ?? []), ...made]);
    }
  }

  const orders: CreatePurchaseOrderRequest[] = [...bySupplier].map(([supplierId, orderLines]) => ({
    supplierId,
    lines: orderLines,
  }));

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
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        alignItems={{ sm: "center" }}
        justifyContent="space-between"
      >
        <Typography color="text.secondary">
          Each low part shows the cheapest way to cover what is short, and other ways to buy it.
          Nothing goes on an order until you choose it.
        </Typography>
        <Button variant="outlined" onClick={useAll} sx={{ flexShrink: 0 }}>
          Use all recommendations
        </Button>
      </Stack>
      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={2}
        alignItems={{ xs: "stretch", md: "center" }}
        useFlexGap
      >
        <PageSearch
          label="Search parts"
          placeholder="Part name, code or reference"
          value={search}
          onChange={setSearch}
        />
        {everyGroup.length > 1 && (
          <FilterSelect
            label="Supplier"
            allLabel="All suppliers"
            value={supplier}
            onChange={setSupplier}
            options={everyGroup.map((group) => ({
              value: group.supplierId ?? NOBODY,
              label: group.supplierName ?? "No supplier set",
            }))}
          />
        )}
        <SortSelect sort={sort} />
      </Stack>
      {error !== null && (
        <Alert severity="error" role="alert">
          {error.fieldError("lines") ?? error.fieldError("packs") ?? error.message}
        </Alert>
      )}
      {groups.length === 0 && (
        <EmptyState
          title="No parts matched that search"
          description="Try fewer words, or choose all suppliers."
          action={
            <Button
              onClick={() => {
                setSearch("");
                setSupplier("");
              }}
            >
              Clear search
            </Button>
          }
        />
      )}
      {groups.map((group) => (
        <Paper
          key={group.supplierId ?? NOBODY}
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
              {group.lines.length} {group.lines.length === 1 ? "part" : "parts"}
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
          <Stack divider={<Box sx={{ borderTop: 1, borderColor: "divider" }} />}>
            {group.lines.map((line) => (
              <ReorderLine
                key={line.itemId}
                line={line}
                choice={chosen[line.itemId]}
                onChoose={(choice) => choose(line.itemId, choice)}
              />
            ))}
          </Stack>
        </Paper>
      ))}
      <Box>
        <Button
          variant="contained"
          size="large"
          onClick={create}
          disabled={creating || orders.length === 0}
        >
          {creating
            ? "Creating…"
            : orders.length === 0
              ? "Nothing chosen yet"
              : `Create ${String(orders.length)} draft ${orders.length === 1 ? "order" : "orders"}`}
        </Button>
        {hiddenChosen > 0 && (
          <Typography role="status" variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {hiddenChosen} chosen {hiddenChosen === 1 ? "part is" : "parts are"} hidden by the
            current filters and will be included.
          </Typography>
        )}
      </Box>
    </Stack>
  );
}

function ReorderLine({
  line,
  choice,
  onChoose,
}: {
  readonly line: OrderSuggestionLineView;
  readonly choice: Choice | undefined;
  readonly onChoose: (choice: Choice | undefined) => void;
}): ReactElement {
  const [recommended, ...others] = line.options;
  const suppliers = new Set(line.packs.map((pack) => pack.supplierId));
  const packLabelOf = (pack: PackChoiceView): string =>
    `${suppliers.size > 1 ? `${pack.supplierName} · ` : ""}${pack.label}${
      pack.packPrice === null ? " · no price" : ` · ${formatPounds(pack.packPrice)}`
    }`;
  const packOf = (id: string): PackChoiceView | undefined =>
    line.packs.find((pack) => pack.id === id);

  const setRow = (index: number, change: { packId?: string; packs?: string }): void => {
    if (choice === undefined) return;

    const rows = choice.lines.map((row, at) => (at === index ? { ...row, ...change } : row));
    const supplierId =
      index === 0 && change.packId !== undefined
        ? (packOf(change.packId)?.supplierId ?? choice.supplierId)
        : choice.supplierId;

    /* One line is one supplier, so a row from a supplier that is no longer the line's goes. */
    onChoose({
      supplierId,
      lines: rows.filter((row) => packOf(row.packId)?.supplierId === supplierId),
    });
  };

  const addRow = (): void => {
    if (choice === undefined) return;

    const free = line.packs.find(
      (pack) =>
        pack.supplierId === choice.supplierId &&
        !choice.lines.some((row) => row.packId === pack.id),
    );

    if (free !== undefined) {
      onChoose({ ...choice, lines: [...choice.lines, { packId: free.id, packs: "1" }] });
    }
  };

  const cost =
    choice === undefined
      ? null
      : previewCost(
          choice.lines.map((row) => ({
            packs: row.packs.trim(),
            packPrice: packOf(row.packId)?.packPrice ?? null,
          })),
        );
  const canAdd =
    choice !== undefined &&
    line.packs.some(
      (pack) =>
        pack.supplierId === choice.supplierId &&
        !choice.lines.some((row) => row.packId === pack.id),
    );

  return (
    <Box sx={{ px: 2.5, py: 2 }}>
      <Stack
        direction={{ xs: "column", sm: "row" }}
        justifyContent="space-between"
        spacing={0.5}
        sx={{ mb: 1 }}
      >
        <Box>
          <Typography
            component={RouterLink}
            to={`/inventory/${line.itemId}`}
            sx={{ fontWeight: 700, color: "text.primary", textDecoration: "none" }}
          >
            {line.itemName}
          </Typography>
          <Typography variant="caption" display="block" color="text.secondary">
            {line.itemReference}
          </Typography>
        </Box>
        <Typography variant="body2" color="text.secondary">
          Have {formatQuantity(line.available)} of {formatQuantity(line.level)}
          {Number(line.onOrder) > 0 && ` · ${formatQuantity(line.onOrder)} already ordered`}
          {" · "}
          <strong>short {formatQuantity(line.short)}</strong>
          {line.unit !== "ea" && ` ${line.unit}`}
        </Typography>
      </Stack>

      {recommended === undefined && (
        <Typography color="text.secondary">
          Nobody sells this yet, so there is nothing to order.
        </Typography>
      )}

      {recommended !== undefined && choice === undefined && (
        <Stack spacing={1.25}>
          <Box
            sx={{
              border: 1,
              borderColor: "success.main",
              borderRadius: 1.5,
              bgcolor: "success.50",
              p: 1.5,
            }}
          >
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
              <Chip size="small" color="success" label="Recommended" />
              <Typography sx={{ fontWeight: 700 }}>
                {describeOrderOption(recommended, line.packs)}
              </Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Cheapest way to cover {formatQuantity(line.short)} · {recommended.supplierName} ·{" "}
              {optionCost(recommended)} before VAT
            </Typography>
            <Button
              variant="outlined"
              sx={{ mt: 1 }}
              onClick={() => onChoose(choiceOf(recommended))}
            >
              Use this
            </Button>
          </Box>
          {others.length > 0 && (
            <Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
                Other ways
              </Typography>
              {others.map((option) => (
                <Stack
                  key={`${option.kind}-${option.supplierId}-${option.lines.map((row) => row.packId).join()}`}
                  direction="row"
                  spacing={1}
                  alignItems="center"
                  sx={{ py: 0.25 }}
                >
                  <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>
                    <strong>{kindLabels[option.kind]}:</strong>{" "}
                    {describeOrderOption(option, line.packs)} ({formatQuantity(option.units)}
                    {" in all"}
                    {option.supplierId !== recommended.supplierId && `, ${option.supplierName}`}) ·{" "}
                    {optionCost(option)}
                  </Typography>
                  <Button size="small" onClick={() => onChoose(choiceOf(option))}>
                    Use
                  </Button>
                </Stack>
              ))}
            </Box>
          )}
        </Stack>
      )}

      {recommended !== undefined && choice !== undefined && (
        <Stack spacing={1.25}>
          {choice.lines.map((row, index) => (
            <Stack key={row.packId} direction="row" spacing={1} alignItems="center">
              <TextField
                select
                size="small"
                label="Pack"
                value={row.packId}
                onChange={(event) => setRow(index, { packId: event.target.value })}
                slotProps={{
                  htmlInput: { "aria-label": `Pack for ${line.itemName}` },
                }}
                sx={{ flex: 1, minWidth: 0 }}
              >
                {line.packs
                  .filter(
                    (pack) =>
                      (index === 0 || pack.supplierId === choice.supplierId) &&
                      (pack.id === row.packId ||
                        !choice.lines.some((other) => other.packId === pack.id)),
                  )
                  .map((pack) => (
                    <MenuItem key={pack.id} value={pack.id}>
                      {packLabelOf(pack)}
                    </MenuItem>
                  ))}
              </TextField>
              <TextField
                size="small"
                label="Packs"
                value={row.packs}
                onChange={(event) => setRow(index, { packs: decimalText(event.target.value) })}
                slotProps={{
                  ...decimalInputSlotProps,
                  htmlInput: {
                    ...decimalInputSlotProps.htmlInput,
                    "aria-label": `Packs of ${line.itemName}`,
                  },
                }}
                sx={{ width: 90 }}
              />
              <IconButton
                size="small"
                aria-label={`Remove ${packOf(row.packId)?.label ?? "pack"} from ${line.itemName}`}
                onClick={() =>
                  choice.lines.length === 1
                    ? onChoose(undefined)
                    : onChoose({
                        ...choice,
                        lines: choice.lines.filter((_other, at) => at !== index),
                      })
                }
              >
                <CloseRounded fontSize="small" />
              </IconButton>
            </Stack>
          ))}
          <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
            {canAdd && (
              <Button size="small" startIcon={<AddRounded />} onClick={addRow}>
                Add another pack
              </Button>
            )}
            {sameAs(choice, recommended) ? (
              <Chip size="small" color="success" label="Matches the recommendation" />
            ) : (
              <>
                <Chip size="small" color="warning" label="You changed it" />
                <Button size="small" onClick={() => onChoose(choiceOf(recommended))}>
                  Use the recommendation instead
                </Button>
              </>
            )}
            <Button size="small" color="inherit" onClick={() => onChoose(undefined)}>
              Leave off
            </Button>
            <Typography sx={{ ml: "auto", fontWeight: 700 }}>
              {cost === null ? "No price yet" : `${formatPounds(cost)} before VAT`}
            </Typography>
          </Stack>
        </Stack>
      )}
    </Box>
  );
}

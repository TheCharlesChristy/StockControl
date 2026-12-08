import {
  Alert,
  Autocomplete,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
} from "@mui/material";
import type {
  ItemSummaryView,
  SupplierDetailView,
  SupplierItemView,
} from "@stockcontrol/contracts";
import { useCallback, useState, type FormEvent, type ReactElement } from "react";

import type { ApiError } from "../../api/ApiClient";
import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { formatQuantity } from "../../components/DataStates";
import { decimalInputSlotProps, decimalText } from "../../components/decimal-input";
import { useDebouncedValue } from "../../hooks/use-debounced-value";

/**
 * Adds a part to what a supplier sells, or edits one already there (then the
 * part is fixed and only the pack size, price and reference change).
 */
export function AddSupplierPartDialog({
  supplier,
  part,
  onClose,
  onSaved,
}: {
  readonly supplier: SupplierDetailView;
  readonly part?: SupplierItemView | undefined;
  readonly onClose: () => void;
  readonly onSaved: (supplier: SupplierDetailView) => void;
}): ReactElement {
  const api = useApi();
  const [picked, setPicked] = useState<ItemSummaryView | null>(null);
  const [search, setSearch] = useState("");
  const [packSize, setPackSize] = useState(
    part === undefined ? "1" : formatQuantity(part.packSize),
  );
  const [unitPrice, setUnitPrice] = useState(part?.unitPrice ?? "");
  const [reference, setReference] = useState(part?.supplierReference ?? "");
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);

  const settled = useDebouncedValue(search.trim(), 250);
  const ready = settled.length >= 2;
  const loadMatches = useCallback(
    async (signal: AbortSignal): Promise<readonly ItemSummaryView[]> =>
      ready
        ? (await api.listItems({ search: settled, limit: 8 }, signal)).rows.filter(
            (row) => row.isActive,
          )
        : [],
    [api, settled, ready],
  );
  const lookup = useResource(loadMatches);
  const taken = new Set(supplier.items.map((item) => item.itemId));
  const matches =
    search.trim().length >= 2 ? (lookup.data ?? []).filter((match) => !taken.has(match.id)) : [];

  const itemId = part?.itemId ?? picked?.id;

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();

    if (itemId === undefined) return;

    setSaving(true);
    setError(null);

    void api
      .setSupplierItem(supplier.id, itemId, {
        packSize: packSize.trim().replace(",", "."),
        unitPrice: unitPrice.trim().length === 0 ? null : unitPrice.trim(),
        supplierReference: reference.trim().length === 0 ? null : reference.trim(),
      })
      .then(onSaved)
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setSaving(false));
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{part === undefined ? "Add a part" : part.itemName}</DialogTitle>
      <form onSubmit={submit} noValidate>
        <DialogContent dividers>
          <Stack spacing={2.5}>
            {error !== null && !error.hasFieldErrors && (
              <Alert severity="error" role="alert">
                {error.message}
              </Alert>
            )}
            {part === undefined && (
              <Autocomplete
                options={matches}
                loading={search.trim().length >= 2 && lookup.status === "loading"}
                inputValue={search}
                onInputChange={(_event, value, reason) => {
                  if (reason !== "reset") setSearch(value);
                }}
                value={picked}
                onChange={(_event, next) => setPicked(next)}
                filterOptions={(options) => options}
                getOptionLabel={(option) => `${option.reference} — ${option.name}`}
                noOptionsText={
                  search.trim().length < 2 ? "Type a name, code or part number" : "No parts match"
                }
                renderInput={(params) => <TextField {...params} label="Part" required autoFocus />}
              />
            )}
            <TextField
              label="Pack size"
              value={packSize}
              onChange={(event) => setPackSize(decimalText(event.target.value))}
              disabled={saving}
              slotProps={decimalInputSlotProps}
              error={error?.fieldError("packSize") !== undefined}
              helperText={
                error?.fieldError("packSize") ??
                "How many come in a pack. Suggested orders are rounded up to whole packs."
              }
            />
            <TextField
              label="Typical price each (£)"
              value={unitPrice}
              onChange={(event) => setUnitPrice(decimalText(event.target.value))}
              disabled={saving}
              slotProps={decimalInputSlotProps}
              error={error?.fieldError("unitPrice") !== undefined}
              helperText={error?.fieldError("unitPrice") ?? "Optional."}
            />
            <TextField
              label="Their code for it"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              disabled={saving}
              error={error?.fieldError("supplierReference") !== undefined}
              helperText={error?.fieldError("supplierReference") ?? "Optional."}
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={saving || itemId === undefined}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

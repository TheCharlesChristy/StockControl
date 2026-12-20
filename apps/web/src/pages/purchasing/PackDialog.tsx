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
  SupplierPackView,
} from "@stockcontrol/contracts";
import { packLabel } from "@stockcontrol/contracts";
import { useCallback, useState, type FormEvent, type ReactElement } from "react";

import type { ApiError } from "../../api/ApiClient";
import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { formatQuantity } from "../../components/DataStates";
import { decimalInputSlotProps, decimalText } from "../../components/decimal-input";
import { useDebouncedValue } from "../../hooks/use-debounced-value";
import { formatPounds } from "../../money";
import { previewEach } from "./pack-money";

/** The part a pack belongs to, when it is already known. */
export interface PackPart {
  readonly itemId: string;
  readonly itemName: string;
  readonly unit: string;
}

/**
 * Adds a pack to what a supplier sells, or edits one. A pack is one size a
 * part comes in, priced for the whole pack before VAT. With no `part` it first
 * asks which part (the first pack of a part is how a supplier comes to sell
 * it); with one, the part is fixed. `initial` pre-fills a new pack, for when an
 * invoice billed a pack the supplier's list does not have yet.
 */
export function PackDialog({
  supplierId,
  taken,
  part,
  pack,
  initial,
  onClose,
  onSaved,
}: {
  readonly supplierId: string;
  /** Parts the supplier already sells, which "Add a part" does not offer again. */
  readonly taken?: ReadonlySet<string> | undefined;
  readonly part?: PackPart | undefined;
  readonly pack?: SupplierPackView | undefined;
  readonly initial?:
    { readonly packPrice?: string | null; readonly supplierReference?: string | null } | undefined;
  readonly onClose: () => void;
  readonly onSaved: (supplier: SupplierDetailView) => void;
}): ReactElement {
  const api = useApi();
  const [picked, setPicked] = useState<ItemSummaryView | null>(null);
  const [search, setSearch] = useState("");
  const [name, setName] = useState(pack?.name ?? "");
  const [packSize, setPackSize] = useState(pack === undefined ? "" : formatQuantity(pack.packSize));
  const [packPrice, setPackPrice] = useState(pack?.packPrice ?? initial?.packPrice ?? "");
  const [reference, setReference] = useState(
    pack?.supplierReference ?? initial?.supplierReference ?? "",
  );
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
  const matches =
    search.trim().length >= 2
      ? (lookup.data ?? []).filter((match) => !(taken?.has(match.id) ?? false))
      : [];

  const itemId = part?.itemId ?? picked?.id;
  const unit = part?.unit ?? picked?.unit ?? "";
  const each = previewEach(packPrice, packSize.length === 0 ? "" : packSize);

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();

    if (itemId === undefined) return;

    const body = {
      name: name.trim().length === 0 ? null : name.trim(),
      packSize: packSize.trim().replace(",", "."),
      packPrice: packPrice.trim().length === 0 ? null : packPrice.trim(),
      supplierReference: reference.trim().length === 0 ? null : reference.trim(),
    };

    setSaving(true);
    setError(null);

    void (
      pack === undefined
        ? api.addSupplierPack(supplierId, itemId, body)
        : api.updateSupplierPack(supplierId, pack.id, body)
    )
      .then(onSaved)
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setSaving(false));
  };

  const preview =
    packSize.trim().length > 0 && Number(packSize) > 0
      ? packLabel({ name: name.trim().length === 0 ? null : name.trim(), packSize }, unit)
      : null;

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>
        {pack !== undefined
          ? `Edit ${pack.label}`
          : part === undefined
            ? "Add a part"
            : `Add a pack · ${part.itemName}`}
      </DialogTitle>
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
            <Stack direction="row" spacing={1.5}>
              <TextField
                label="Pack name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={saving}
                placeholder="Bag, box, case"
                error={error?.fieldError("name") !== undefined}
                helperText={error?.fieldError("name") ?? "Optional."}
                sx={{ flex: 1 }}
              />
              <TextField
                label="How many in it"
                value={packSize}
                onChange={(event) => setPackSize(decimalText(event.target.value))}
                disabled={saving}
                required
                slotProps={decimalInputSlotProps}
                error={error?.fieldError("packSize") !== undefined}
                helperText={
                  error?.fieldError("packSize") ?? (unit.length > 0 ? `In ${unit}.` : " ")
                }
                sx={{ width: 140 }}
              />
            </Stack>
            <TextField
              label="Price for the whole pack (£, before VAT)"
              value={packPrice}
              onChange={(event) => setPackPrice(decimalText(event.target.value))}
              disabled={saving}
              slotProps={decimalInputSlotProps}
              error={error?.fieldError("packPrice") !== undefined}
              helperText={
                error?.fieldError("packPrice") ??
                (each === null ? "Optional." : `${formatPounds(each)} each`)
              }
            />
            <TextField
              label="Their code for this pack"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              disabled={saving}
              error={error?.fieldError("supplierReference") !== undefined}
              helperText={error?.fieldError("supplierReference") ?? "Optional."}
            />
            {preview !== null && (
              <Alert severity="info" icon={false}>
                Shows as <strong>{preview}</strong>. Orders are made in whole packs.
              </Alert>
            )}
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

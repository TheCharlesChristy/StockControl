import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type {
  OrderLineInput,
  PurchaseOrderDetailView,
  SupplierDetailView,
} from "@stockcontrol/contracts";
import { useState, type FormEvent, type ReactElement } from "react";

import type { ApiError } from "../../api/ApiClient";
import { useApi } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { formatQuantity } from "../../components/DataStates";
import { decimalInputSlotProps, decimalText } from "../../components/decimal-input";
import { formatPounds } from "../../money";
import { previewCost } from "./pack-money";

/**
 * Makes a new draft order from a supplier's packs, or edits an existing draft.
 * Every pack the supplier sells is listed under its part; a blank number of
 * packs means "not on this order", and a part can be on the order in more than
 * one pack. Mounted only while open.
 */
export function OrderLinesDialog({
  supplier,
  order,
  onClose,
  onSaved,
}: {
  readonly supplier: SupplierDetailView;
  readonly order?: PurchaseOrderDetailView | undefined;
  readonly onClose: () => void;
  readonly onSaved: (order: PurchaseOrderDetailView) => void;
}): ReactElement {
  const api = useApi();
  const sizeOf = (packId: string): number =>
    Number(
      supplier.items.flatMap((item) => item.packs).find((pack) => pack.id === packId)?.packSize ??
        "1",
    );
  const older = (order?.lines ?? []).filter((line) => line.pack === null && line.packId !== null);
  const lost = (order?.lines ?? []).filter((line) => line.packId === null);

  const [packs, setPacks] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(
      (order?.lines ?? []).flatMap((line) =>
        line.packId === null
          ? []
          : [
              [
                line.packId,
                formatQuantity(
                  line.pack === null
                    ? String(Math.ceil(Number(line.quantityOrdered) / sizeOf(line.packId)))
                    : line.pack.packsOrdered,
                ),
              ],
            ],
      ),
    ),
  );
  const [prices, setPrices] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(
      (order?.lines ?? []).flatMap((line) =>
        line.packId === null || line.pack === null || line.pack.packPrice === null
          ? []
          : [[line.packId, line.pack.packPrice]],
      ),
    ),
  );
  const [expectedOn, setExpectedOn] = useState(order?.expectedOn ?? "");
  const [note, setNote] = useState(order?.note ?? "");
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);

  const allPacks = supplier.items.flatMap((item) => item.packs);
  const chosen = allPacks.filter((pack) => (packs[pack.id] ?? "").trim().length > 0);
  const total = previewCost(
    chosen.map((pack) => ({
      packs: (packs[pack.id] ?? "").trim(),
      packPrice: (prices[pack.id] ?? "").trim() || pack.packPrice,
    })),
  );

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setError(null);

    const lines: OrderLineInput[] = chosen.map((pack) => {
      const price = (prices[pack.id] ?? "").trim();

      return {
        packId: pack.id,
        packs: (packs[pack.id] ?? "").trim().replace(",", "."),
        ...(price.length > 0 ? { packPrice: price } : {}),
      };
    });

    setSaving(true);
    const request =
      order === undefined
        ? api.createPurchaseOrder({
            supplierId: supplier.id,
            expectedOn: expectedOn.length === 0 ? null : expectedOn,
            note: note.trim().length === 0 ? null : note,
            lines,
          })
        : api.updatePurchaseOrder(order.id, {
            expectedOn: expectedOn.length === 0 ? null : expectedOn,
            note: note.trim().length === 0 ? null : note,
            lines,
          });

    void request
      .then(onSaved)
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setSaving(false));
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="md">
      <DialogTitle>
        {order === undefined ? `New order from ${supplier.name}` : `Edit ${order.reference}`}
      </DialogTitle>
      <form onSubmit={submit} noValidate>
        <DialogContent dividers>
          <Stack spacing={2}>
            {error !== null && (
              <Alert severity="error" role="alert">
                {error.fieldError("lines") ??
                  error.fieldError("packs") ??
                  error.fieldError("packPrice") ??
                  error.message}
              </Alert>
            )}
            <Typography color="text.secondary">
              Type how many packs of each to order. Leave a pack blank to leave it off; a part can
              be ordered in more than one pack. The price is copied onto the order now, so changing
              a supplier&apos;s list price later does not alter an order already made.
            </Typography>
            {older.length > 0 && (
              <Alert severity="info">
                Some lines were made before packs, in single units. They are shown here in whole
                packs, rounded up.
              </Alert>
            )}
            {lost.length > 0 && (
              <Alert severity="warning">
                {lost.length === 1 ? "A line" : `${String(lost.length)} lines`} on this order is for
                a pack the supplier no longer sells, and will be dropped if you save.
              </Alert>
            )}
            {supplier.items.length === 0 && (
              <Alert severity="info">
                This supplier has no parts yet. Add the parts they sell on the supplier page first.
              </Alert>
            )}
            {supplier.items.map((item) => (
              <Box key={item.itemId}>
                <Typography sx={{ fontWeight: 700 }}>{item.itemName}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                  {item.itemReference}
                </Typography>
                <Stack spacing={1.5}>
                  {item.packs.map((pack) => (
                    <Stack
                      key={pack.id}
                      direction={{ xs: "column", sm: "row" }}
                      spacing={1.5}
                      alignItems={{ sm: "center" }}
                    >
                      <Typography sx={{ flex: 1, minWidth: 0 }}>
                        {pack.label}
                        <Typography component="span" color="text.secondary">
                          {pack.packPrice === null
                            ? " · no price"
                            : ` · ${formatPounds(pack.packPrice)}`}
                          {pack.supplierReference !== null && ` · code ${pack.supplierReference}`}
                        </Typography>
                      </Typography>
                      <TextField
                        size="small"
                        label="Packs"
                        value={packs[pack.id] ?? ""}
                        onChange={(event) =>
                          setPacks((current) => ({
                            ...current,
                            [pack.id]: decimalText(event.target.value),
                          }))
                        }
                        disabled={saving}
                        slotProps={{
                          ...decimalInputSlotProps,
                          htmlInput: {
                            ...decimalInputSlotProps.htmlInput,
                            "aria-label": `Packs of ${item.itemName}, ${pack.label}`,
                          },
                        }}
                        sx={{ width: { sm: 110 } }}
                      />
                      <TextField
                        size="small"
                        label="Pack price (£)"
                        value={prices[pack.id] ?? ""}
                        placeholder={
                          pack.packPrice === null ? "" : formatPounds(pack.packPrice).slice(1)
                        }
                        onChange={(event) =>
                          setPrices((current) => ({
                            ...current,
                            [pack.id]: decimalText(event.target.value),
                          }))
                        }
                        disabled={saving}
                        slotProps={{
                          ...decimalInputSlotProps,
                          inputLabel: { shrink: true },
                          htmlInput: {
                            ...decimalInputSlotProps.htmlInput,
                            "aria-label": `Pack price for ${item.itemName}, ${pack.label}`,
                          },
                        }}
                        sx={{ width: { sm: 140 } }}
                      />
                    </Stack>
                  ))}
                </Stack>
              </Box>
            ))}
            {chosen.length > 0 && (
              <Typography sx={{ fontWeight: 700 }}>
                {total === null
                  ? "Some lines have no price yet."
                  : `About ${formatPounds(total)} before VAT`}
              </Typography>
            )}
            <TextField
              label="Expected on"
              type="date"
              value={expectedOn}
              onChange={(event) => setExpectedOn(event.target.value)}
              disabled={saving}
              slotProps={{ inputLabel: { shrink: true } }}
              error={error?.fieldError("expectedOn") !== undefined}
              helperText={error?.fieldError("expectedOn") ?? "Optional."}
            />
            <TextField
              label="Note for the supplier"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              disabled={saving}
              multiline
              minRows={2}
              helperText="Optional. Appears on the printed order and in the CSV note."
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={saving || allPacks.length === 0}>
            {saving ? "Saving…" : order === undefined ? "Create draft order" : "Save changes"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

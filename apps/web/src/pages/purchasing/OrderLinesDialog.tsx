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

interface Row {
  readonly itemId: string;
  readonly reference: string;
  readonly name: string;
  readonly unit: string;
  readonly packSize: string | null;
  /** What the supplier usually charges, shown as the placeholder when no price is typed. */
  readonly usualPrice: string | null;
}

/**
 * Makes a new draft order from a supplier's parts, or edits an existing draft.
 * Every part the supplier is known to sell is listed; a blank quantity means
 * "not on this order". Mounted only while open.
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
  const rows: readonly Row[] = [
    ...supplier.items.map((item) => ({
      itemId: item.itemId,
      reference: item.itemReference,
      name: item.itemName,
      unit: item.unit,
      packSize: item.packSize,
      usualPrice: item.unitPrice,
    })),
    /* A part on the order that the supplier no longer lists must not silently vanish. */
    ...(order?.lines ?? [])
      .filter((line) => !supplier.items.some((item) => item.itemId === line.itemId))
      .map((line) => ({
        itemId: line.itemId,
        reference: line.itemReference,
        name: line.itemName,
        unit: line.unit,
        packSize: null,
        usualPrice: line.unitPrice,
      })),
  ];

  const [quantities, setQuantities] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(
      (order?.lines ?? []).map((line) => [line.itemId, formatQuantity(line.quantityOrdered)]),
    ),
  );
  const [prices, setPrices] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(
      (order?.lines ?? []).flatMap((line) =>
        line.unitPrice === null ? [] : [[line.itemId, line.unitPrice]],
      ),
    ),
  );
  const [expectedOn, setExpectedOn] = useState(order?.expectedOn ?? "");
  const [note, setNote] = useState(order?.note ?? "");
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setError(null);

    const lines: OrderLineInput[] = rows
      .filter((row) => (quantities[row.itemId] ?? "").trim().length > 0)
      .map((row) => {
        const price = (prices[row.itemId] ?? "").trim();

        return {
          itemId: row.itemId,
          quantity: (quantities[row.itemId] ?? "").trim().replace(",", "."),
          ...(price.length > 0 ? { unitPrice: price } : {}),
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
                {error.fieldError("lines") ?? error.fieldError("quantity") ?? error.message}
              </Alert>
            )}
            <Typography color="text.secondary">
              Type how many of each part to order. Leave a part blank to leave it off. The price is
              copied onto the order now, so changing a supplier&apos;s usual price later does not
              alter an order already made.
            </Typography>
            {rows.length === 0 && (
              <Alert severity="info">
                This supplier has no parts yet. Add the parts they sell on the supplier page first.
              </Alert>
            )}
            {rows.map((row) => (
              <Stack
                key={row.itemId}
                direction={{ xs: "column", sm: "row" }}
                spacing={1.5}
                alignItems={{ sm: "center" }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700 }}>{row.name}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {row.reference}
                    {row.packSize !== null && ` · packs of ${formatQuantity(row.packSize)}`}
                  </Typography>
                </Box>
                <TextField
                  size="small"
                  label={`Quantity (${row.unit})`}
                  value={quantities[row.itemId] ?? ""}
                  onChange={(event) =>
                    setQuantities((current) => ({
                      ...current,
                      [row.itemId]: decimalText(event.target.value),
                    }))
                  }
                  disabled={saving}
                  slotProps={decimalInputSlotProps}
                  sx={{ width: { sm: 140 } }}
                />
                <TextField
                  size="small"
                  label="Unit price (£)"
                  value={prices[row.itemId] ?? ""}
                  placeholder={row.usualPrice === null ? "" : formatPounds(row.usualPrice).slice(1)}
                  onChange={(event) =>
                    setPrices((current) => ({
                      ...current,
                      [row.itemId]: decimalText(event.target.value),
                    }))
                  }
                  disabled={saving}
                  slotProps={{ ...decimalInputSlotProps, inputLabel: { shrink: true } }}
                  sx={{ width: { sm: 140 } }}
                />
              </Stack>
            ))}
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
          <Button type="submit" variant="contained" disabled={saving || rows.length === 0}>
            {saving ? "Saving…" : order === undefined ? "Create draft order" : "Save changes"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

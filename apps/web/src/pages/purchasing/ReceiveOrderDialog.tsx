import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { PurchaseOrderDetailView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";

import type { ApiError } from "../../api/ApiClient";
import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { ErrorState, formatQuantity, LoadingRows } from "../../components/DataStates";
import { decimalInputSlotProps, decimalText } from "../../components/decimal-input";
import { formatPounds } from "../../money";

/**
 * Books a delivery in against an order: real stock goes into the chosen store,
 * each line at the price paid, and that price becomes the part's last-paid cost
 * (so the cost follows whichever pack arrived last). A pack line is received in
 * packs and stock goes in as units. Prefilled with what is still to arrive; an
 * extra case on the lorry goes through Goods in rather than over-receiving an
 * order.
 */
export function ReceiveOrderDialog({
  order,
  onClose,
  onReceived,
}: {
  readonly order: PurchaseOrderDetailView;
  readonly onClose: () => void;
  readonly onReceived: (order: PurchaseOrderDetailView) => void;
}): ReactElement {
  const api = useApi();
  const outstanding = order.lines.filter((line) => Number(line.quantityOutstanding) > 0);
  const loadStores = useCallback(
    async (signal: AbortSignal) =>
      (await api.listLocations(signal)).locations
        .filter((place) => place.kind === "Store" && place.isActive)
        .sort((left, right) => left.code.localeCompare(right.code)),
    [api],
  );
  const stores = useResource(loadStores);
  const [chosen, setChosen] = useState("");
  const [quantities, setQuantities] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(
      outstanding.map((line) => [
        line.id,
        formatQuantity(line.pack === null ? line.quantityOutstanding : line.pack.packsOutstanding),
      ]),
    ),
  );
  const [prices, setPrices] = useState<Readonly<Record<string, string>>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);

  const storeId = chosen !== "" ? chosen : (stores.data?.[0]?.id ?? "");
  const lines = outstanding.filter((line) => (quantities[line.id] ?? "").trim().length > 0);

  const submit = (): void => {
    setSaving(true);
    setError(null);

    void api
      .receivePurchaseOrder(order.id, {
        locationId: storeId,
        lines: lines.map((line) => {
          const price = (prices[line.id] ?? "").trim();

          return {
            lineId: line.id,
            quantity: (quantities[line.id] ?? "").trim().replace(",", "."),
            ...(price.length > 0 ? { price } : {}),
          };
        }),
      })
      .then(onReceived)
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setSaving(false));
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Receive delivery for {order.reference}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {error !== null && (
            <Alert severity="error" role="alert">
              {error.fieldError("quantity") ?? error.fieldError("lines") ?? error.message}
            </Alert>
          )}
          {stores.status === "loading" && <LoadingRows rows={2} label="Loading stores" />}
          {stores.status === "error" && stores.error !== undefined && (
            <ErrorState error={stores.error} onRetry={stores.reload} />
          )}
          {stores.data !== undefined && (
            <TextField
              select
              label="Put it into"
              value={storeId}
              onChange={(event) => setChosen(event.target.value)}
              disabled={saving}
            >
              {stores.data.map((store) => (
                <MenuItem key={store.id} value={store.id}>
                  {store.code} · {store.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <Typography color="text.secondary">
            Change a quantity if only part of it arrived, or clear it for a part that did not come.
            Fill in a price only if you paid something different from the order.
          </Typography>
          {outstanding.map((line) => {
            const packSize = line.pack === null ? null : Number(line.pack.packSize);
            const arrived = Number((quantities[line.id] ?? "").replace(",", "."));

            return (
              <Stack
                key={line.id}
                direction={{ xs: "column", sm: "row" }}
                spacing={1.5}
                alignItems={{ sm: "center" }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700 }}>
                    {line.itemName}
                    {line.pack !== null && ` · ${line.pack.label}`}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {line.pack === null
                      ? `${formatQuantity(line.quantityOutstanding)} still to come`
                      : `${formatQuantity(line.pack.packsOutstanding)} ${
                          Number(line.pack.packsOutstanding) === 1 ? "pack" : "packs"
                        } still to come`}
                    {packSize !== null &&
                      Number.isFinite(arrived) &&
                      arrived > 0 &&
                      ` · stock goes up by ${formatQuantity(String(Math.round(arrived * packSize * 1000) / 1000))} ${line.unit}`}
                  </Typography>
                </Box>
                <TextField
                  size="small"
                  label={line.pack === null ? `Arrived (${line.unit})` : "Packs arrived"}
                  value={quantities[line.id] ?? ""}
                  onChange={(event) =>
                    setQuantities((current) => ({
                      ...current,
                      [line.id]: decimalText(event.target.value),
                    }))
                  }
                  disabled={saving}
                  slotProps={{
                    ...decimalInputSlotProps,
                    htmlInput: {
                      ...decimalInputSlotProps.htmlInput,
                      "aria-label": `Arrived of ${line.itemName}${
                        line.pack === null ? "" : `, ${line.pack.label}`
                      }`,
                    },
                  }}
                  sx={{ width: { sm: 130 } }}
                />
                <TextField
                  size="small"
                  label={line.pack === null ? "Paid each (£)" : "Paid per pack (£)"}
                  value={prices[line.id] ?? ""}
                  placeholder={
                    line.pack === null
                      ? line.unitPrice === null
                        ? ""
                        : formatPounds(line.unitPrice).slice(1)
                      : line.pack.packPrice === null
                        ? ""
                        : formatPounds(line.pack.packPrice).slice(1)
                  }
                  onChange={(event) =>
                    setPrices((current) => ({
                      ...current,
                      [line.id]: decimalText(event.target.value),
                    }))
                  }
                  disabled={saving}
                  slotProps={{ ...decimalInputSlotProps, inputLabel: { shrink: true } }}
                  sx={{ width: { sm: 150 } }}
                />
              </Stack>
            );
          })}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={saving || storeId === "" || lines.length === 0}
        >
          {saving ? "Receiving…" : "Receive into stock"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

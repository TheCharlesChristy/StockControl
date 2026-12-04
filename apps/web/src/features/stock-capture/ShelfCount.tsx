import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { LocationView } from "@stockcontrol/contracts";
import { useId, useState, type FormEvent, type ReactElement } from "react";

export type ShelfCounts = readonly {
  readonly id: string;
  readonly name: string;
  readonly quantity: string;
  readonly unit: string;
  readonly ready: boolean;
}[];

export function isShelfQuantity(quantity: string): boolean {
  return (
    /^\d+(?:\.\d{1,3})?$/u.test(quantity) &&
    Number(quantity) > 0 &&
    Number(quantity) <= 1_000_000_000
  );
}

export function ShelfPicker({
  stores,
  currentId,
  onChoose,
  onClose,
}: {
  readonly stores: readonly LocationView[];
  readonly currentId: string;
  readonly onChoose: (id: string) => void;
  readonly onClose: () => void;
}): ReactElement {
  const id = useId();
  const [location, setLocation] = useState(currentId);
  const valid = stores.some(({ id: storeId }) => storeId === location);
  return (
    <Dialog open onClose={onClose} aria-labelledby={id} fullWidth maxWidth="xs">
      <DialogTitle id={id}>Choose a shelf</DialogTitle>
      <DialogContent>
        {stores.length > 0 ? (
          <TextField
            select
            fullWidth
            label="Stock location"
            value={valid ? location : ""}
            sx={{ mt: 1 }}
            onChange={(event) => setLocation(event.target.value)}
          >
            {stores.map((store) => (
              <MenuItem key={store.id} value={store.id}>
                {store.code} · {store.path || store.name}
              </MenuItem>
            ))}
          </TextField>
        ) : (
          <Typography>Add a storage location in Locations to start a count.</Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!valid} onClick={() => onChoose(location)}>
          Start counting
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function ShelfCountEntry({
  shelf,
  item,
  unit,
  initialQuantity,
  previousTotal,
  error,
  busy,
  onSave,
  onClose,
}: {
  readonly shelf: string;
  readonly item: string;
  readonly unit: string;
  readonly initialQuantity: string;
  readonly error: string | null;
  readonly busy: boolean;
  readonly previousTotal?: string | undefined;
  readonly onSave: (quantity: string, scanNext: boolean) => void;
  readonly onClose: () => void;
}): ReactElement {
  const id = useId();
  const [quantity, setQuantity] = useState(initialQuantity);
  const valid = isShelfQuantity(quantity);
  const save = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (valid && !busy) onSave(quantity, true);
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} aria-labelledby={id} fullWidth maxWidth="xs">
      <form onSubmit={save}>
        <DialogTitle id={id}>{item}</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            {error !== null && <Alert severity="error">{error}</Alert>}
            <Typography variant="body2" color="text.secondary">
              {shelf}
              {unit === "" ? "" : ` · counted in ${unit}`}
            </Typography>
            <Stack direction="row" spacing={1} alignItems="flex-start">
              <TextField
                disabled={busy}
                autoFocus
                fullWidth
                label="Total on shelf"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
                slotProps={{ htmlInput: { inputMode: "decimal" } }}
                helperText={
                  previousTotal === undefined ? undefined : `Previously counted: ${previousTotal}`
                }
              />
              {unit !== "" && (
                <Button
                  variant="outlined"
                  sx={{ whiteSpace: "nowrap", mt: 1 }}
                  disabled={busy || (quantity !== "" && !valid)}
                  onClick={() =>
                    setQuantity(String((Math.round(Number(quantity) * 1000) + 1000) / 1000))
                  }
                >
                  +1
                </Button>
              )}
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ flexWrap: "wrap" }}>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button disabled={!valid || busy} onClick={() => onSave(quantity, false)}>
            Save count
          </Button>
          <Button type="submit" variant="contained" disabled={!valid || busy}>
            Save and scan next
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

export function ShelfSummary({
  shelf,
  counts,
  busy,
  onChange,
  onFinish,
  onConfirm,
}: {
  readonly shelf: string;
  readonly counts: ShelfCounts;
  readonly busy: boolean;
  readonly onChange: () => void;
  readonly onFinish: () => void;
  readonly onConfirm: () => void;
}): ReactElement {
  const [review, setReview] = useState(false);
  const ready = counts.filter((count) => count.ready);
  const pending = counts.length - ready.length;
  const id = useId();
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} justifyContent="space-between">
        <Box>
          <Typography variant="subtitle2">Counting {shelf}</Typography>
          <Typography variant="body2" color="text.secondary">
            {ready.length} ready to book in · {pending} to review
          </Typography>
        </Box>
        <Stack direction="row" spacing={0.5} flexWrap="wrap">
          <Button size="small" disabled={busy} onClick={onChange}>
            Switch shelf
          </Button>
          <Button size="small" disabled={busy} onClick={onFinish}>
            Exit count
          </Button>
          {ready.length > 0 && (
            <Button size="small" variant="outlined" disabled={busy} onClick={() => setReview(true)}>
              {busy ? "Booking in…" : "Review count"}
            </Button>
          )}
        </Stack>
      </Stack>
      <Dialog
        open={review}
        onClose={() => setReview(false)}
        aria-labelledby={id}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle id={id}>Opening stock · {shelf}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5}>
            <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
              {ready.map((count) => (
                <li key={count.id}>
                  {count.name} · {count.quantity} {count.unit}
                </li>
              ))}
            </Box>
            {pending > 0 && (
              <Alert severity="info">{pending} still to review after booking these in.</Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReview(false)}>Back</Button>
          <Button
            variant="contained"
            disabled={ready.length === 0 || busy}
            onClick={() => {
              setReview(false);
              onConfirm();
            }}
          >
            Confirm opening stock
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}

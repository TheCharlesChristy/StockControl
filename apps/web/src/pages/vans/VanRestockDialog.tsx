import CloseRounded from "@mui/icons-material/CloseRounded";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import type { VanDetailView } from "@stockcontrol/contracts";
import { useState, type FormEvent, type ReactElement } from "react";

import type { ApiError } from "../../api/ApiClient";
import { useApi } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { formatQuantity } from "../../components/DataStates";
import { decimalInputSlotProps, decimalText } from "../../components/decimal-input";

interface VanRestockDialogProps {
  readonly van: VanDetailView;
  readonly onClose: () => void;
  readonly onSent: () => void;
}

/**
 * The gap to each part's usual level, ready to send as one request. Quantities
 * can be changed or a line dropped first; nothing moves until the office has
 * said yes and chosen the store it comes from.
 */
export function VanRestockDialog({ van, onClose, onSent }: VanRestockDialogProps): ReactElement {
  const api = useApi();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));
  const below = van.lines.filter((line) => line.belowLevel);
  const [quantities, setQuantities] = useState<Readonly<Record<string, string>>>(
    Object.fromEntries(below.map((line) => [line.itemId, formatQuantity(line.shortfall)])),
  );
  const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set());
  const [note, setNote] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [sending, setSending] = useState(false);

  const kept = below.filter((line) => !dropped.has(line.itemId));
  const complete =
    kept.length > 0 && kept.every((line) => Number(decimalText(quantities[line.itemId] ?? "")) > 0);

  const send = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setSending(true);
    setError(null);

    void api
      .createStockRequestBasket({
        vanId: van.id,
        lines: kept.map((line) => ({
          itemId: line.itemId,
          quantity: (quantities[line.itemId] ?? "").replace(",", "."),
        })),
        ...(note.trim() === "" ? {} : { note: note.trim() }),
      })
      .then(onSent)
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setSending(false));
  };

  return (
    <Dialog
      open
      onClose={sending ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      fullScreen={fullScreen}
    >
      <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        Restock {van.name}
        <IconButton aria-label="Close" onClick={onClose} edge="end">
          <CloseRounded />
        </IconButton>
      </DialogTitle>
      <form onSubmit={send} noValidate>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Typography color="text.secondary">
              These fill the gap to the level the van should hold. Change a number or take a line
              off first. The office decides, and nothing moves until they do.
            </Typography>
            {error !== null && (
              <Alert severity="error" role="alert">
                {error.message}
              </Alert>
            )}
            {kept.length === 0 && <Alert severity="info">There is nothing left to ask for.</Alert>}
            {kept.map((line) => (
              <Stack key={line.itemId} direction="row" spacing={1.5} alignItems="center">
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography noWrap sx={{ fontWeight: 700 }}>
                    {line.itemName}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    has {formatQuantity(line.quantity)} · should hold{" "}
                    {formatQuantity(line.level ?? "0")}
                  </Typography>
                </Box>
                <TextField
                  size="small"
                  label={`Qty (${line.unit})`}
                  value={quantities[line.itemId] ?? ""}
                  onChange={(event) =>
                    setQuantities((current) => ({
                      ...current,
                      [line.itemId]: decimalText(event.target.value),
                    }))
                  }
                  slotProps={{
                    htmlInput: {
                      ...decimalInputSlotProps.htmlInput,
                      "aria-label": `Quantity of ${line.itemName}`,
                    },
                  }}
                  sx={{ width: 104 }}
                />
                <IconButton
                  aria-label={`Leave out ${line.itemName}`}
                  onClick={() => setDropped((current) => new Set([...current, line.itemId]))}
                >
                  <CloseRounded fontSize="small" />
                </IconButton>
              </Stack>
            ))}
            <TextField
              label="Note (optional)"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              multiline
              minRows={2}
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={onClose} disabled={sending}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={sending || !complete}
            startIcon={sending ? <CircularProgress size={18} color="inherit" /> : null}
          >
            {sending ? "Sending…" : `Send to the office (${String(kept.length)})`}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

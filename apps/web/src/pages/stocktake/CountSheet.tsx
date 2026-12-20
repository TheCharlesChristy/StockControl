import AddRounded from "@mui/icons-material/AddRounded";
import RemoveRounded from "@mui/icons-material/RemoveRounded";
import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  IconButton,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useState, type FormEvent, type ReactElement } from "react";

import { asApiError } from "../../api/as-api-error";
import { decimalInputSlotProps, decimalText } from "../../components/decimal-input";

export interface CountTarget {
  readonly itemId: string;
  readonly itemName: string;
  readonly itemReference: string;
  readonly unit: string;
  readonly counted: string | null;
}

interface CountSheetProps {
  readonly target: CountTarget;
  readonly onClose: () => void;
  /** Resolves when the count is saved; a rejection is shown in the sheet. */
  readonly onSave: (quantity: string) => Promise<void>;
}

const VALID = /^\d+(\.\d{1,3})?$/u;

const step = (text: string, by: 1 | -1): string => {
  const current = Number(decimalText(text));
  const base = Number.isFinite(current) ? current : 0;

  return String(Math.max(0, Math.round((base + by) * 1000) / 1000));
};

/**
 * One part's count, on a sheet that rises from the bottom of a phone so the
 * list stays visible behind it. "None here" is its own button because zero is
 * an answer, not an empty box: an empty box means nobody has looked.
 */
export function CountSheet({ target, onClose, onSave }: CountSheetProps): ReactElement {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const [text, setText] = useState(target.counted ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const quantity = decimalText(text.trim());
  const valid = VALID.test(quantity);

  const save = (value: string): void => {
    setSaving(true);
    setProblem(null);
    onSave(value).catch((caught: unknown) => {
      setProblem(asApiError(caught).message);
      setSaving(false);
    });
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (valid) save(quantity);
  };

  return (
    <Dialog
      open
      onClose={saving ? undefined : onClose}
      fullWidth
      maxWidth="xs"
      sx={
        phone
          ? {
              "& .MuiDialog-container": { alignItems: "flex-end" },
              "& .MuiDialog-paper": { m: 0, width: "100%", borderRadius: "20px 20px 0 0" },
            }
          : undefined
      }
    >
      <Stack component="form" onSubmit={submit} spacing={2} sx={{ p: 2.5 }}>
        <div>
          <Typography variant="h3" component="h2">
            {target.itemName}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {target.itemReference} · counted in {target.unit}
          </Typography>
        </div>
        <Typography>How many are there?</Typography>
        <Stack direction="row" spacing={2} alignItems="center" justifyContent="center">
          <IconButton
            aria-label="One fewer"
            onClick={() => setText(step(text, -1))}
            sx={{ width: 52, height: 52, border: 1, borderColor: "divider" }}
          >
            <RemoveRounded />
          </IconButton>
          <TextField
            autoFocus
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="0"
            label="Quantity"
            error={text.trim() !== "" && !valid}
            slotProps={{
              ...decimalInputSlotProps,
              htmlInput: { ...decimalInputSlotProps.htmlInput, style: { textAlign: "center" } },
            }}
            sx={{ width: 140 }}
          />
          <IconButton
            aria-label="One more"
            onClick={() => setText(step(text, 1))}
            sx={{ width: 52, height: 52, border: 1, borderColor: "divider" }}
          >
            <AddRounded />
          </IconButton>
        </Stack>
        {problem !== null && <Alert severity="error">{problem}</Alert>}
        <Button
          type="submit"
          variant="contained"
          size="large"
          disabled={!valid || saving}
          startIcon={saving ? <CircularProgress size={16} /> : undefined}
          sx={{ minHeight: 52 }}
        >
          Save count
        </Button>
        <Button
          variant="outlined"
          size="large"
          disabled={saving}
          onClick={() => save("0")}
          sx={{ minHeight: 52 }}
        >
          None here (0)
        </Button>
        <Button onClick={onClose} disabled={saving} sx={{ minHeight: 44 }}>
          Close without saving
        </Button>
      </Stack>
    </Dialog>
  );
}

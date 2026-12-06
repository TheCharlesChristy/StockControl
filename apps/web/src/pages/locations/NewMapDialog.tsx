import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { CreateMapRequest } from "@stockcontrol/contracts";
import { useState, type FormEvent, type ReactElement } from "react";

import { mapCodeFor } from "./map-code";

interface NewMapDialogProps {
  readonly open: boolean;
  readonly takenCodes: readonly string[];
  readonly saving: boolean;
  readonly onCreate: (request: CreateMapRequest) => void;
  readonly onClose: () => void;
}

/** A map needs a name; its code is made from it. */
export function NewMapDialog({
  open,
  takenCodes,
  saving,
  onCreate,
  onClose,
}: NewMapDialogProps): ReactElement {
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="new-map-title">
      <NewMapForm takenCodes={takenCodes} saving={saving} onCreate={onCreate} onClose={onClose} />
    </Dialog>
  );
}

function NewMapForm({
  takenCodes,
  saving,
  onCreate,
  onClose,
}: Omit<NewMapDialogProps, "open">): ReactElement {
  const [name, setName] = useState("");
  const trimmed = name.trim();

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (trimmed === "" || saving) return;
    onCreate({ code: mapCodeFor(trimmed, takenCodes), name: trimmed });
  };

  return (
    <form onSubmit={submit}>
      <DialogTitle id="new-map-title">Create a map</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            A map is a floor, a unit or a yard. Once it exists you can add the racks and shelves
            inside it.
          </Typography>
          <TextField
            autoFocus
            fullWidth
            label="Map name"
            placeholder="For example Main stockroom"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          {trimmed !== "" && (
            <Typography variant="caption" color="text.secondary">
              Its code will be {mapCodeFor(trimmed, takenCodes)}.
            </Typography>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" variant="contained" disabled={trimmed === "" || saving}>
          {saving ? "Creating…" : "Create map"}
        </Button>
      </DialogActions>
    </form>
  );
}

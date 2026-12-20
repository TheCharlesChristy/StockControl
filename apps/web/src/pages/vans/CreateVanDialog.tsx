import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import type { VanSummaryView } from "@stockcontrol/contracts";
import { useState, type FormEvent, type ReactElement } from "react";

import type { ApiError } from "../../api/ApiClient";
import { useApi } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";

interface CreateVanDialogProps {
  readonly existing: readonly VanSummaryView[];
  readonly onClose: () => void;
  readonly onCreated: (vanId: string) => void;
}

/** Mounted only while open, so its fields need no resetting. */
export function CreateVanDialog({
  existing,
  onClose,
  onCreated,
}: CreateVanDialogProps): ReactElement {
  const api = useApi();
  const [name, setName] = useState("");
  const [copyFrom, setCopyFrom] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setSaving(true);
    setError(null);

    void api
      .createVan({ name, ...(copyFrom === "" ? {} : { copyLevelsFromVanId: copyFrom }) })
      .then((van) => onCreated(van.id))
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setSaving(false));
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>New van</DialogTitle>
      <form onSubmit={submit} noValidate>
        <DialogContent dividers>
          <Stack spacing={2.5}>
            {error !== null && !error.hasFieldErrors && (
              <Alert severity="error" role="alert">
                {error.message}
              </Alert>
            )}
            <TextField
              required
              autoFocus
              label="Van name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={saving}
              error={error?.fieldError("name") !== undefined}
              helperText={error?.fieldError("name") ?? "For example Van 1, or the plate number."}
            />
            {existing.length > 0 && (
              <TextField
                select
                label="Copy usual levels from"
                value={copyFrom}
                onChange={(event) => setCopyFrom(event.target.value)}
                disabled={saving}
                helperText="Optional. You can change the levels afterwards."
              >
                <MenuItem value="">Start empty</MenuItem>
                {existing.map((van) => (
                  <MenuItem key={van.id} value={van.id}>
                    {van.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={saving || name.trim() === ""}>
            {saving ? "Creating…" : "Create van"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

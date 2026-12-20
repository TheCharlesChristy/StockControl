import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  Typography,
} from "@mui/material";
import type { VanDetailView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";

import type { ApiError } from "../../api/ApiClient";
import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { ErrorState, LoadingRows } from "../../components/DataStates";

interface VanDriversDialogProps {
  readonly van: VanDetailView;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}

export function VanDriversDialog({ van, onClose, onSaved }: VanDriversDialogProps): ReactElement {
  const api = useApi();
  const load = useCallback((signal: AbortSignal) => api.listUsers(signal), [api]);
  const users = useResource(load);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    new Set(van.drivers.map((driver) => driver.userId)),
  );
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);

  const people = (users.data?.users ?? []).filter(
    (person) => person.isActive && (person.role === "Engineer" || chosen.has(person.id)),
  );

  const save = (): void => {
    setSaving(true);
    setError(null);

    void api
      .setVanDrivers(van.id, [...chosen])
      .then(onSaved)
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setSaving(false));
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Who drives {van.name}?</DialogTitle>
      <DialogContent dividers>
        {users.status === "loading" && <LoadingRows rows={3} label="Loading the team" />}
        {users.status === "error" && users.error !== undefined && (
          <ErrorState error={users.error} onRetry={users.reload} />
        )}
        {users.status === "ready" && (
          <>
            <Typography color="text.secondary" sx={{ mb: 1.5 }}>
              Drivers can book stock out of this van and ask for it to be restocked. Two people can
              share one.
            </Typography>
            {error !== null && (
              <Alert severity="error" role="alert" sx={{ mb: 1.5 }}>
                {error.message}
              </Alert>
            )}
            {people.length === 0 && <Typography>There are no engineers to choose from.</Typography>}
            <FormGroup>
              {people.map((person) => (
                <FormControlLabel
                  key={person.id}
                  label={`${person.displayName}${person.role === "Engineer" ? "" : ` (${person.role})`}`}
                  control={
                    <Checkbox
                      checked={chosen.has(person.id)}
                      onChange={(event) =>
                        setChosen((current) => {
                          const next = new Set(current);
                          if (event.target.checked) next.add(person.id);
                          else next.delete(person.id);
                          return next;
                        })
                      }
                    />
                  }
                />
              ))}
            </FormGroup>
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} disabled={saving || users.status !== "ready"}>
          {saving ? "Saving…" : "Save drivers"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
} from "@mui/material";
import type { SupplierDetailView } from "@stockcontrol/contracts";
import { useState, type FormEvent, type ReactElement } from "react";

import type { ApiError } from "../../api/ApiClient";
import { useApi } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";

/** Mounted only while open. Supplier contacts are business contacts, not staff. */
export function SupplierDialog({
  supplier,
  onClose,
  onSaved,
}: {
  readonly supplier?: SupplierDetailView | undefined;
  readonly onClose: () => void;
  readonly onSaved: (supplier: SupplierDetailView) => void;
}): ReactElement {
  const api = useApi();
  const [name, setName] = useState(supplier?.name ?? "");
  const [contactName, setContactName] = useState(supplier?.contactName ?? "");
  const [email, setEmail] = useState(supplier?.email ?? "");
  const [phone, setPhone] = useState(supplier?.phone ?? "");
  const [notes, setNotes] = useState(supplier?.notes ?? "");
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const body = { name, contactName, email, phone, notes };

    void (supplier === undefined ? api.createSupplier(body) : api.updateSupplier(supplier.id, body))
      .then(onSaved)
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setSaving(false));
  };

  const field = (key: string): string | undefined => error?.fieldError(key);

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{supplier === undefined ? "New supplier" : `Edit ${supplier.name}`}</DialogTitle>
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
              label="Supplier name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={saving}
              error={field("name") !== undefined}
              helperText={field("name") ?? "For example Screwfix Trade"}
            />
            <TextField
              label="Contact"
              value={contactName}
              onChange={(event) => setContactName(event.target.value)}
              disabled={saving}
              error={field("contactName") !== undefined}
              helperText={field("contactName") ?? "Optional. Who you usually deal with there."}
            />
            <TextField
              label="Email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={saving}
              error={field("email") !== undefined}
              helperText={
                field("email") ??
                "Optional. StockControl never emails a supplier: you download the order and send it yourself."
              }
            />
            <TextField
              label="Phone"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              disabled={saving}
              error={field("phone") !== undefined}
              helperText={field("phone")}
            />
            <TextField
              label="Notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              disabled={saving}
              multiline
              minRows={2}
              error={field("notes") !== undefined}
              helperText={
                field("notes") ?? "Optional. Account number, delivery days, anything useful."
              }
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={saving}>
            {saving ? "Saving…" : supplier === undefined ? "Add supplier" : "Save changes"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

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
  Typography,
} from "@mui/material";
import type { SupplierDetailView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { ErrorState, LoadingRows } from "../../components/DataStates";
import { OrderLinesDialog } from "./OrderLinesDialog";

/**
 * Starts an order from nothing: pick who it is for, then say what to buy. An
 * order is always for one supplier, so that is the first question; the second
 * step is the same box the supplier's own page uses. Mounted only while open.
 * The new order is a draft until the person has sent it from their own email.
 */
export function NewOrderDialog({ onClose }: { readonly onClose: () => void }): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const load = useCallback(async (signal: AbortSignal) => api.listSuppliers(signal), [api]);
  const suppliers = useResource(load);
  const [chosen, setChosen] = useState("");
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [supplier, setSupplier] = useState<SupplierDetailView | null>(null);

  const active = (suppliers.data ?? []).filter(({ isActive }) => isActive);

  if (supplier !== null) {
    return (
      <OrderLinesDialog
        supplier={supplier}
        onClose={onClose}
        onSaved={(order) => {
          onClose();
          void navigate(`/purchasing/orders/${order.id}`);
        }}
      />
    );
  }

  const next = (): void => {
    setOpening(true);
    setProblem(null);
    void api
      .getSupplier(chosen)
      .then(setSupplier)
      .catch((caught: unknown) => setProblem(asApiError(caught).message))
      .finally(() => setOpening(false));
  };

  return (
    <Dialog open onClose={opening ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>New order</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {problem !== null && (
            <Alert severity="error" role="alert">
              {problem}
            </Alert>
          )}
          {suppliers.status === "loading" && suppliers.data === undefined && (
            <LoadingRows rows={2} label="Loading suppliers" />
          )}
          {suppliers.status === "error" && suppliers.error !== undefined && (
            <ErrorState error={suppliers.error} onRetry={suppliers.reload} />
          )}
          {suppliers.data !== undefined && active.length === 0 && (
            <Typography color="text.secondary">
              There is nobody to order from yet. Add a supplier and the parts they sell first.
            </Typography>
          )}
          {active.length > 0 && (
            <TextField
              select
              autoFocus
              label="Who is it for?"
              value={chosen}
              onChange={(event) => setChosen(event.target.value)}
              disabled={opening}
              helperText="Then pick the parts to buy from them."
            >
              {active.map((option) => (
                <MenuItem key={option.id} value={option.id}>
                  {option.name}
                </MenuItem>
              ))}
            </TextField>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={opening}>
          Cancel
        </Button>
        {suppliers.data !== undefined && active.length === 0 ? (
          <Button
            variant="contained"
            component={RouterLink}
            to="/purchasing?tab=suppliers"
            onClick={onClose}
          >
            Go to suppliers
          </Button>
        ) : (
          <Button variant="contained" onClick={next} disabled={opening || chosen === ""}>
            {opening ? "Opening…" : "Next"}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

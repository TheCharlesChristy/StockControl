import {
  Alert,
  Autocomplete,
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
import type { ItemSummaryView, JobSummaryView } from "@stockcontrol/contracts";
import { useCallback, useEffect, useState, type FormEvent, type ReactElement } from "react";

import { ApiError } from "../api/ApiClient";
import { useApi, useResource } from "../api/ApiContext";
import { formatQuantity } from "./DataStates";
import { ItemAvatar } from "./ItemAvatar";
import { decimalInputSlotProps, decimalText } from "./decimal-input";

/** Each dialog is mounted only while open, so no field ever needs resetting. */
export function ReserveDialog({
  job,
  item,
  onClose,
  onDone,
}: {
  readonly job?: JobSummaryView;
  readonly item?: ItemSummaryView;
  readonly onClose: () => void;
  readonly onDone: (jobId: string, reservationId: string | null) => void;
}): ReactElement {
  const api = useApi();
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<readonly ItemSummaryView[]>([]);
  const [selected, setSelected] = useState<ItemSummaryView | null>(item ?? null);
  const [selectedJob, setSelectedJob] = useState<JobSummaryView | null>(job ?? null);
  const loadJobs = useCallback(
    (signal: AbortSignal) =>
      job === undefined ? api.listJobs({ status: "Open" }, signal) : Promise.resolve(undefined),
    [api, job],
  );
  const jobs = useResource(loadJobs);
  const [quantity, setQuantity] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiError | undefined>(undefined);

  useEffect(() => {
    if (item !== undefined) return;
    const controller = new AbortController();

    void api
      .listItems({ search, limit: 20 }, controller.signal)
      .then((result) => setOptions(result.rows))
      .catch(() => setOptions([]));

    return (): void => {
      controller.abort();
    };
  }, [api, item, search]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();

    if (selected === null || selectedJob === null) {
      return;
    }

    setSubmitting(true);
    setError(undefined);

    void api
      .reserve(selectedJob.id, { itemId: selected.id, quantity })
      .then((result) => {
        onClose();
        onDone(selectedJob.id, result.reservationId);
      })
      .catch((caught: unknown) =>
        setError(
          caught instanceof ApiError
            ? caught
            : new ApiError(0, "network.unreachable", "Could not reach StockControl."),
        ),
      )
      .finally(() => setSubmitting(false));
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>
        {job === undefined ? "Reserve stock for a job" : `Reserve stock for job ${job.number}`}
      </DialogTitle>
      <form onSubmit={handleSubmit} noValidate>
        <DialogContent dividers>
          <Stack spacing={2.5}>
            {error !== undefined && !error.hasFieldErrors && (
              <Alert severity={error.isPermissionDenied ? "warning" : "error"} role="alert">
                {error.message}
              </Alert>
            )}
            {item !== undefined && (
              <Typography>
                {item.reference} — {item.name}
              </Typography>
            )}
            {job === undefined && (
              <Autocomplete
                options={jobs.data?.jobs ?? []}
                value={selectedJob}
                onChange={(_, next) => setSelectedJob(next)}
                getOptionLabel={(option) => `${option.number} — ${option.name}`}
                isOptionEqualToValue={(option, value) => option.id === value.id}
                loading={jobs.status === "loading"}
                disabled={submitting}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    required
                    autoFocus
                    label="Job"
                    error={jobs.status === "error"}
                    helperText={jobs.error?.message}
                  />
                )}
              />
            )}
            {item === undefined && (
              <Autocomplete
                options={[...options]}
                value={selected}
                onChange={(_, next) => setSelected(next)}
                onInputChange={(_, next) => setSearch(next)}
                getOptionLabel={(option) => `${option.reference} — ${option.name}`}
                isOptionEqualToValue={(option, value) => option.id === value.id}
                renderOption={(props, option) => (
                  <li {...props} key={option.id}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <ItemAvatar name={option.name} photoUrl={option.coverPhotoUrl} size={32} />
                      <Box>
                        <Typography component="span" sx={{ fontWeight: 700 }}>
                          {option.reference}
                        </Typography>{" "}
                        {option.name}
                        <Typography variant="body2" color="text.secondary">
                          {formatQuantity(option.available)} {option.unit} available
                        </Typography>
                      </Box>
                    </Stack>
                  </li>
                )}
                renderInput={(params) => (
                  <TextField {...params} required autoFocus label="Item" disabled={submitting} />
                )}
              />
            )}
            <TextField
              required
              label="Quantity"
              value={quantity}
              onChange={(event) => setQuantity(decimalText(event.target.value))}
              disabled={submitting}
              slotProps={decimalInputSlotProps}
              error={error?.fieldError("quantity") !== undefined}
              helperText={
                error?.fieldError("quantity") ??
                (selected === null
                  ? "This commits stock to the job without moving it yet."
                  : `${formatQuantity(selected.available)} ${selected.unit} available`)
              }
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={
              submitting ||
              selected === null ||
              selectedJob === null ||
              quantity.trim().length === 0
            }
          >
            {submitting ? "Reserving…" : "Reserve for job"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

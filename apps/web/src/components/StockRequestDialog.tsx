import CloseRounded from "@mui/icons-material/CloseRounded";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import {
  MAX_BASKET_LINES,
  type ItemDetailView,
  type ItemSummaryView,
  type JobSummaryView,
} from "@stockcontrol/contracts";
import { useCallback, useState, type FormEvent, type ReactElement } from "react";

import { ApiError } from "../api/ApiClient";
import { useApi, useResource } from "../api/ApiContext";
import { formatQuantity } from "./DataStates";
import { useDebouncedValue } from "../hooks/use-debounced-value";
import { ItemAvatar } from "./ItemAvatar";
import { StockLevelChip } from "./StockLevelChip";
import { decimalInputSlotProps } from "./decimal-input";

interface RequestLine {
  readonly item: ItemSummaryView;
  readonly quantity: string;
}

interface StockRequestDialogProps {
  /** The part the person was looking at, which starts the request. */
  readonly item: ItemDetailView;
  readonly onClose: () => void;
  readonly onCreated: () => void;
}

/**
 * Asking for stock rather than taking it, for as many parts as the job needs:
 * six parts used to be six dialogs. Naming a job turns an approval into a
 * reservation against that job; leaving it blank records the demand without
 * committing anything, which is how a "we are running out of these" note gets
 * to the Office. Each part is its own request on the server, so the Office can
 * approve, amend or reject them one by one.
 */
export function StockRequestDialog({
  item,
  onClose,
  onCreated,
}: StockRequestDialogProps): ReactElement {
  const api = useApi();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));
  const loadJobs = useCallback(
    (signal: AbortSignal) => api.listJobs({ status: "Open" }, signal),
    [api],
  );
  const jobs = useResource(loadJobs);
  const [lines, setLines] = useState<readonly RequestLine[]>([{ item, quantity: "" }]);
  const [jobId, setJobId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [repeating, setRepeating] = useState(false);
  const [search, setSearch] = useState("");
  /*
   * Typing is bursty, so a lookup waits for a pause rather than for every key.
   */
  const settledSearch = useDebouncedValue(search.trim(), 250);
  const searchReady = settledSearch.length >= 2;
  const loadMatches = useCallback(
    async (signal: AbortSignal): Promise<readonly ItemSummaryView[]> =>
      searchReady
        ? (await api.listItems({ search: settledSearch, limit: 8 }, signal)).rows.filter(
            (row) => row.isActive,
          )
        : [],
    [api, settledSearch, searchReady],
  );
  const lookup = useResource(loadMatches);
  const matches: readonly ItemSummaryView[] = search.trim().length >= 2 ? (lookup.data ?? []) : [];
  const searching =
    search.trim().length >= 2 && (search.trim() !== settledSearch || lookup.status === "loading");

  const openJobs: readonly JobSummaryView[] = jobs.data?.jobs ?? [];
  const taken = new Set(lines.map((line) => line.item.id));

  const asApiError = (cause: unknown): ApiError =>
    cause instanceof ApiError
      ? cause
      : new ApiError(0, "network.unreachable", "Could not reach StockControl.");

  const setQuantity = (itemId: string, quantity: string): void =>
    setLines((current) =>
      current.map((line) =>
        line.item.id === itemId ? { ...line, quantity: quantity.replace(",", ".") } : line,
      ),
    );

  /*
   * Starts from the last thing this person asked for: the lines of their latest
   * basket, or that single request. Their own list is asked for explicitly,
   * because the endpoint's default order puts old waiting requests first.
   */
  const repeatLast = (): void => {
    setRepeating(true);
    setError(null);

    api
      .listStockRequests({ mine: "true", limit: 100, offset: 0 })
      .then(async ({ rows }) => {
        const latest = [...rows].sort((left, right) =>
          right.createdAt.localeCompare(left.createdAt),
        )[0];

        if (latest === undefined) {
          setError(new ApiError(0, "requests.none", "You have not asked for anything yet."));
          return;
        }

        const previous =
          latest.batchId === null ? [latest] : rows.filter((row) => row.batchId === latest.batchId);
        const items = await Promise.all(previous.map((row) => api.getItem(row.itemId)));

        setLines(
          previous.flatMap((row, index) => {
            const found = items[index];
            return found === undefined || !found.isActive
              ? []
              : [{ item: found, quantity: formatQuantity(row.quantity) }];
          }),
        );
        setJobId(
          latest.jobId !== null && openJobs.some((job) => job.id === latest.jobId)
            ? latest.jobId
            : "",
        );
      })
      .catch((cause: unknown) => setError(asApiError(cause)))
      .finally(() => setRepeating(false));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    const common = {
      jobId: jobId.length === 0 ? null : jobId,
      note: note.length === 0 ? null : note,
    };
    const send =
      lines.length === 1
        ? api.createStockRequest({
            itemId: lines[0]?.item.id ?? "",
            quantity: lines[0]?.quantity ?? "",
            ...common,
          })
        : api.createStockRequestBasket({
            lines: lines.map((line) => ({ itemId: line.item.id, quantity: line.quantity })),
            ...common,
          });

    send
      .then(() => onCreated())
      .catch((cause: unknown) => setError(asApiError(cause)))
      .finally(() => setSubmitting(false));
  };

  const canSend =
    lines.length > 0 &&
    lines.every((line) => Number(line.quantity.trim()) > 0) &&
    !submitting &&
    !repeating;

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" fullScreen={fullScreen}>
      <Stack component="form" onSubmit={handleSubmit} sx={{ minHeight: 0, flex: 1 }}>
        <DialogTitle sx={{ display: "flex", alignItems: "center" }}>
          <Box sx={{ flex: 1 }}>Ask for stock</Box>
          <IconButton onClick={onClose} aria-label="Close" edge="end">
            <CloseRounded />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <TextField
              select
              label="Where will you use it?"
              value={jobId}
              onChange={(event) => setJobId(event.target.value)}
              error={error?.fieldError("jobId") !== undefined}
              helperText={
                error?.fieldError("jobId") ??
                "Choose a job if this is for a specific site. Otherwise it goes to the general stock queue."
              }
              fullWidth
            >
              <MenuItem value="">General stock request</MenuItem>
              {openJobs.map((job) => (
                <MenuItem key={job.id} value={job.id}>
                  {job.number} — {job.name}
                </MenuItem>
              ))}
            </TextField>

            <Stack spacing={0} divider={<Box sx={{ borderTop: 1, borderColor: "divider" }} />}>
              {lines.map((line, index) => (
                <Stack
                  key={line.item.id}
                  direction="row"
                  spacing={1.5}
                  alignItems="center"
                  sx={{ py: 1.5 }}
                >
                  <ItemAvatar name={line.item.name} photoUrl={line.item.coverPhotoUrl} size={36} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={600} sx={{ overflowWrap: "anywhere" }}>
                      {line.item.name}
                    </Typography>
                    <Stack
                      direction="row"
                      spacing={0.75}
                      alignItems="center"
                      useFlexGap
                      flexWrap="wrap"
                    >
                      <Typography variant="body2" color="text.secondary">
                        {line.item.reference} · {formatQuantity(line.item.available)} available
                      </Typography>
                      <StockLevelChip item={line.item} />
                    </Stack>
                  </Box>
                  <TextField
                    label={`Qty (${line.item.unit})`}
                    value={line.quantity}
                    onChange={(event) => setQuantity(line.item.id, event.target.value)}
                    slotProps={{
                      htmlInput: {
                        ...decimalInputSlotProps.htmlInput,
                        /*
                         * The visible label is short to fit beside the name; the
                         * spoken one says which part, which matters once a basket
                         * holds several.
                         */
                        "aria-label": `Quantity of ${line.item.name}`,
                      },
                    }}
                    size="small"
                    autoFocus={index === 0}
                    required
                    error={index === 0 && error?.fieldError("quantity") !== undefined}
                    sx={{ width: 96 }}
                  />
                  {lines.length > 1 && (
                    <IconButton
                      aria-label={`Remove ${line.item.name}`}
                      onClick={() =>
                        setLines((current) =>
                          current.filter((candidate) => candidate.item.id !== line.item.id),
                        )
                      }
                    >
                      <CloseRounded fontSize="small" />
                    </IconButton>
                  )}
                </Stack>
              ))}
            </Stack>

            {error?.fieldError("quantity") !== undefined && (
              <Typography variant="body2" color="error">
                {error.fieldError("quantity")}
              </Typography>
            )}

            {lines.length < MAX_BASKET_LINES && (
              <Autocomplete
                options={matches.filter((match) => !taken.has(match.id))}
                loading={searching}
                inputValue={search}
                onInputChange={(_event, value, reason) => {
                  if (reason !== "reset") setSearch(value);
                }}
                value={null}
                onChange={(_event, picked) => {
                  if (picked !== null) {
                    setLines((current) => [...current, { item: picked, quantity: "1" }]);
                    setSearch("");
                  }
                }}
                filterOptions={(options) => options}
                getOptionLabel={(option) => `${option.reference} — ${option.name}`}
                noOptionsText={
                  search.trim().length < 2 ? "Type a name, code or part number" : "No parts match"
                }
                renderInput={(params) => (
                  <TextField {...params} label="Add another part" size="small" />
                )}
                renderOption={(props, option) => (
                  <li {...props} key={option.id}>
                    <Stack>
                      <Typography>{option.name}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {option.reference} · {formatQuantity(option.available)} available
                      </Typography>
                    </Stack>
                  </li>
                )}
              />
            )}

            <Button
              onClick={repeatLast}
              disabled={repeating || submitting}
              sx={{ alignSelf: "flex-start", minHeight: 44 }}
            >
              {repeating ? "Looking up your last request…" : "Repeat my last request"}
            </Button>

            <TextField
              label="Note (optional)"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              multiline
              minRows={2}
              placeholder="Why you need it, or when by"
              fullWidth
            />

            {error !== null && !error.hasFieldErrors && (
              <Alert severity={error.isPermissionDenied ? "warning" : "error"} role="alert">
                {error.message}
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={!canSend} sx={{ minHeight: 44 }}>
            {submitting
              ? "Sending…"
              : lines.length === 1
                ? "Send request"
                : `Send request (${String(lines.length)} parts)`}
          </Button>
        </DialogActions>
      </Stack>
    </Dialog>
  );
}

import AddRounded from "@mui/icons-material/AddRounded";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import type { LocationView, StocktakeSummaryView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { useCapability } from "../../auth/useCapability";
import {
  EmptyState,
  ErrorState,
  formatDate,
  LoadingRows,
  PageHeader,
} from "../../components/DataStates";
import { PhoneList, PhoneListItem } from "../../components/PhoneList";
import { usePhone } from "../../components/usePhone";
import { statusColours, statusLabels } from "./stocktake-format";

function progress(count: StocktakeSummaryView): string {
  return count.status === "Counting"
    ? `${count.countedLines} of ${count.totalLines} counted`
    : `${count.countedLines} counted`;
}

function StartDialog({
  onClose,
  onStarted,
}: {
  readonly onClose: () => void;
  readonly onStarted: (id: string) => void;
}): ReactElement {
  const api = useApi();
  const load = useCallback((signal: AbortSignal) => api.listLocations(signal), [api]);
  const locations = useResource(load);
  const [chosen, setChosen] = useState<LocationView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const options = (locations.data?.locations ?? []).filter(
    (location) => location.isActive && location.kind !== "JobSite",
  );

  const start = (): void => {
    if (chosen === null) return;
    setStarting(true);
    setProblem(null);
    void api
      .startStocktake(chosen.id)
      .then((count) => onStarted(count.id))
      .catch((caught: unknown) => {
        setProblem(asApiError(caught).message);
        setStarting(false);
      });
  };

  return (
    <Dialog open onClose={starting ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Start a count</DialogTitle>
      <DialogContent>
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          Choose a store or a van. The count lists every part the system says is there, without
          showing how many, so whoever counts does not just agree with the screen. Normal work
          carries on while it is open.
        </Typography>
        {locations.status === "error" && (
          <Alert severity="error">The places could not be loaded. Close this and try again.</Alert>
        )}
        <Autocomplete
          options={options}
          value={chosen}
          loading={locations.status === "loading"}
          onChange={(_, next) => setChosen(next)}
          getOptionLabel={(location) => `${location.name} (${location.code})`}
          isOptionEqualToValue={(option, value) => option.id === value.id}
          groupBy={(location) => (location.kind === "Van" ? "Vans" : "Stores")}
          renderInput={(params) => (
            <TextField {...params} label="Store or van" autoFocus placeholder="Start typing" />
          )}
        />
        {problem !== null && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {problem}
          </Alert>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={starting} sx={{ minHeight: 44 }}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={start}
          disabled={chosen === null || starting}
          startIcon={starting ? <CircularProgress size={16} /> : undefined}
          sx={{ minHeight: 44 }}
        >
          Start counting
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function CountTable({
  counts,
}: {
  readonly counts: readonly StocktakeSummaryView[];
}): ReactElement {
  const phone = usePhone();

  if (phone) {
    return (
      <Paper variant="outlined">
        <PhoneList label="Stock counts">
          {counts.map((count) => (
            <PhoneListItem key={count.id}>
              <Box
                component={RouterLink}
                to={`/stocktakes/${count.id}`}
                sx={{ display: "block", p: 1.75, color: "inherit", textDecoration: "none" }}
              >
                <Typography sx={{ fontWeight: 800 }}>{count.locationName}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {count.reference} · {progress(count)} · started {formatDate(count.startedAt)}
                </Typography>
                <Chip
                  size="small"
                  color={statusColours[count.status]}
                  label={statusLabels[count.status]}
                  sx={{ mt: 0.75 }}
                />
              </Box>
            </PhoneListItem>
          ))}
        </PhoneList>
      </Paper>
    );
  }

  return (
    <TableContainer component={Paper} variant="outlined">
      <Table aria-label="Stock counts">
        <TableHead>
          <TableRow>
            <TableCell>Count</TableCell>
            <TableCell>Place</TableCell>
            <TableCell>Progress</TableCell>
            <TableCell>Started</TableCell>
            <TableCell>State</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {counts.map((count) => (
            <TableRow key={count.id} hover>
              <TableCell>
                <Typography
                  component={RouterLink}
                  to={`/stocktakes/${count.id}`}
                  sx={{ fontWeight: 800, color: "primary.main", textDecoration: "none" }}
                >
                  {count.reference}
                </Typography>
              </TableCell>
              <TableCell>{count.locationName}</TableCell>
              <TableCell>{progress(count)}</TableCell>
              <TableCell>
                {formatDate(count.startedAt)} by {count.startedByName}
              </TableCell>
              <TableCell>
                <Chip
                  size="small"
                  color={statusColours[count.status]}
                  label={statusLabels[count.status]}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

export function StocktakesPage(): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const canManage = useCapability("manageStock");
  const load = useCallback((signal: AbortSignal) => api.listStocktakes(signal), [api]);
  const counts = useResource(load, { rememberAs: "stocktakes" });
  const [starting, setStarting] = useState(false);
  const list = counts.data ?? [];

  const startButton = (
    <Button variant="contained" startIcon={<AddRounded />} onClick={() => setStarting(true)}>
      Start a count
    </Button>
  );

  return (
    <Box>
      <PageHeader
        eyebrow="Stock counts"
        title={canManage ? "Count a store or a van" : "Counts of my van"}
        description={
          canManage
            ? "Count what is really there, then post the differences as adjustments. Nothing changes in stock until you post."
            : "When the office asks for your van to be counted, it appears here. Count what is in it; you will not be shown what the system expects."
        }
        actions={canManage ? startButton : undefined}
      />

      {counts.status === "loading" && counts.data === undefined && (
        <LoadingRows rows={4} label="Loading stock counts" />
      )}
      {counts.status === "error" && counts.error !== undefined && (
        <ErrorState error={counts.error} onRetry={counts.reload} />
      )}
      {counts.status === "ready" && list.length === 0 && (
        <EmptyState
          title={canManage ? "No counts yet" : "Nothing to count"}
          description={
            canManage
              ? "Start one when you want to check what is really in a store or a van."
              : "The office will ask when your van needs counting."
          }
          action={canManage ? startButton : undefined}
        />
      )}
      {list.length > 0 && (
        <Stack spacing={2}>
          <CountTable counts={list} />
        </Stack>
      )}

      {starting && (
        <StartDialog
          onClose={() => setStarting(false)}
          onStarted={(id) => {
            setStarting(false);
            void navigate(`/stocktakes/${id}`);
          }}
        />
      )}
    </Box>
  );
}

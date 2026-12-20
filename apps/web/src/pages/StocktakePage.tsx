import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Snackbar,
  Typography,
} from "@mui/material";
import type { StocktakeDetailView, StocktakeLineView } from "@stockcontrol/contracts";
import { useCallback, useMemo, useState, type ReactElement } from "react";
import { Link as RouterLink, useNavigate, useParams } from "react-router-dom";

import { useApi, useResource } from "../api/ApiContext";
import { asApiError } from "../api/as-api-error";
import { useCapability } from "../auth/useCapability";
import {
  ErrorState,
  formatDate,
  formatQuantity,
  LoadingRows,
  PageHeader,
} from "../components/DataStates";
import { CountingView } from "./stocktake/CountingView";
import { ReviewView } from "./stocktake/ReviewView";
import { statusColours, statusLabels } from "./stocktake/stocktake-format";

/** What a counter sees once they have finished: their own figures, and that is all. */
function FinishedForCounter({
  stocktake,
}: {
  readonly stocktake: StocktakeDetailView;
}): ReactElement {
  return (
    <Box>
      <Alert severity="success" sx={{ mb: 2 }}>
        {stocktake.status === "Cancelled"
          ? "This count was cancelled."
          : "Counting is finished. The office will review it and let you know if anything needs counting again."}
      </Alert>
      <Box component="ul" aria-label="What was counted" sx={{ listStyle: "none", m: 0, p: 0 }}>
        {stocktake.lines
          .filter((line) => line.counted !== null)
          .map((line) => (
            <Box
              component="li"
              key={line.itemId}
              sx={{
                display: "flex",
                justifyContent: "space-between",
                py: 1,
                borderTop: 1,
                borderColor: "divider",
              }}
            >
              <Typography>{line.itemName}</Typography>
              <Typography sx={{ fontWeight: 800 }}>
                {formatQuantity(line.counted ?? "0")}
              </Typography>
            </Box>
          ))}
      </Box>
    </Box>
  );
}

export function StocktakePage(): ReactElement {
  const { stocktakeId = "" } = useParams();
  const api = useApi();
  const navigate = useNavigate();
  const canManage = useCapability("manageStock");
  const load = useCallback(
    (signal: AbortSignal) => api.getStocktake(stocktakeId, signal),
    [api, stocktakeId],
  );
  const resource = useResource(load);
  /*
   * Saving one count answers with just that line, so the page patches it in
   * rather than reloading a whole store's list for every tap. Anything that
   * changes the count's state answers with the whole count, which replaces it.
   */
  const [latest, setLatest] = useState<StocktakeDetailView | null>(null);
  const [patches, setPatches] = useState<ReadonlyMap<string, StocktakeLineView>>(new Map());
  const [progress, setProgress] = useState<{ counted: number; total: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const base = latest ?? resource.data;

  const lines = useMemo((): readonly StocktakeLineView[] => {
    if (base === undefined) return [];
    const merged = base.lines.map((line) => patches.get(line.itemId) ?? line);
    const known = new Set(base.lines.map((line) => line.itemId));
    const added = [...patches.values()].filter((line) => !known.has(line.itemId));

    return [...merged, ...added].sort((left, right) => left.itemName.localeCompare(right.itemName));
  }, [base, patches]);

  if (base === undefined) {
    return resource.status === "error" && resource.error !== undefined ? (
      <ErrorState error={resource.error} onRetry={resource.reload} />
    ) : (
      <LoadingRows rows={4} label="Loading the count" />
    );
  }

  const replace = (detail: StocktakeDetailView, message?: string): void => {
    setLatest(detail);
    setPatches(new Map());
    setProgress(null);
    if (message !== undefined) setNotice(message);
  };

  const cancel = (): void => {
    setCancelBusy(true);
    setProblem(null);
    void api
      .cancelStocktake(base.id)
      .then(() => navigate("/stocktakes"))
      .catch((caught: unknown) => {
        setProblem(asApiError(caught).message);
        setCancelBusy(false);
        setCancelling(false);
      });
  };

  const counting = base.status === "Counting";
  const countedLines = progress?.counted ?? base.countedLines;
  const totalLines = progress?.total ?? base.totalLines;
  const canCancel = canManage && (counting || base.status === "InReview");

  return (
    /* Room under the last control for the scan button that floats over every page. */
    <Box sx={{ pb: 10 }}>
      <Button
        component={RouterLink}
        to="/stocktakes"
        startIcon={<ArrowBackRounded />}
        sx={{ mb: 1, minHeight: 44 }}
      >
        All counts
      </Button>
      <PageHeader
        eyebrow={base.reference}
        title={`Count: ${base.locationName}`}
        description={`Started ${formatDate(base.startedAt)} by ${base.startedByName}.`}
        actions={<Chip color={statusColours[base.status]} label={statusLabels[base.status]} />}
      />

      {problem !== null && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {problem}
        </Alert>
      )}

      {counting ? (
        <CountingView
          stocktake={base}
          lines={lines}
          countedLines={countedLines}
          totalLines={totalLines}
          onCounted={(line, counted, total) => {
            setPatches((current) => new Map(current).set(line.itemId, line));
            setProgress({ counted, total });
          }}
          onFinished={(detail) =>
            replace(detail, "Finished. The office has been told it is ready to review.")
          }
        />
      ) : base.canReview ? (
        <ReviewView stocktake={base} onChanged={replace} />
      ) : (
        <FinishedForCounter stocktake={base} />
      )}

      {canCancel && (
        <Box sx={{ mt: 3 }}>
          <Button color="error" onClick={() => setCancelling(true)} sx={{ minHeight: 44 }}>
            Cancel this count
          </Button>
        </Box>
      )}

      {cancelling && (
        <Dialog open onClose={cancelBusy ? undefined : () => setCancelling(false)}>
          <DialogTitle>Cancel {base.reference}?</DialogTitle>
          <DialogContent>
            <Typography>
              The count is closed and nothing changes in stock. What was counted is kept on record.
              You can start a fresh count afterwards.
            </Typography>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button
              onClick={() => setCancelling(false)}
              disabled={cancelBusy}
              sx={{ minHeight: 44 }}
            >
              Keep it
            </Button>
            <Button
              color="error"
              variant="contained"
              onClick={cancel}
              disabled={cancelBusy}
              startIcon={cancelBusy ? <CircularProgress size={16} /> : undefined}
              sx={{ minHeight: 44 }}
            >
              Cancel the count
            </Button>
          </DialogActions>
        </Dialog>
      )}
      <Snackbar
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        open={notice !== null}
        autoHideDuration={7000}
        onClose={() => setNotice(null)}
        message={notice ?? ""}
      />
    </Box>
  );
}

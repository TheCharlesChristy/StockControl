import SearchRounded from "@mui/icons-material/SearchRounded";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  InputAdornment,
  LinearProgress,
  Paper,
  Stack,
  Switch,
  FormControlLabel,
  TextField,
  Typography,
} from "@mui/material";
import type {
  ItemSummaryView,
  StocktakeDetailView,
  StocktakeLineView,
} from "@stockcontrol/contracts";
import { useMemo, useState, type ReactElement } from "react";

import { useApi } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { formatQuantity } from "../../components/DataStates";
import { listPanelSx } from "../../components/Rows";
import { AddPartDialog } from "./AddPartDialog";
import { CountSheet, type CountTarget } from "./CountSheet";

/** Rendering thousands of rows to count a handful is what makes a phone stutter. */
const PAGE = 100;

interface CountingViewProps {
  readonly stocktake: StocktakeDetailView;
  /** Lines changed since the page loaded, so one tap does not reload a whole store. */
  readonly lines: readonly StocktakeLineView[];
  readonly countedLines: number;
  readonly totalLines: number;
  readonly onCounted: (line: StocktakeLineView, countedLines: number, totalLines: number) => void;
  readonly onFinished: (detail: StocktakeDetailView) => void;
}

function CountBox({ line }: { readonly line: StocktakeLineView }): ReactElement {
  const done = line.counted !== null;

  return (
    <Box
      aria-hidden
      sx={{
        minWidth: 64,
        height: 40,
        px: 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        border: 1,
        borderRadius: 2,
        fontWeight: done ? 800 : 400,
        borderColor: done ? "success.light" : "divider",
        bgcolor: done ? "rgba(31,122,77,0.10)" : "transparent",
        color: done ? "text.primary" : "text.disabled",
      }}
    >
      {line.counted === null ? "tap" : formatQuantity(line.counted)}
    </Box>
  );
}

/**
 * The counter's screen. It lists every part the ledger expects, without saying
 * how many, and records one number per part. Nothing here can show the expected
 * figure because the server does not send it until the count is finished.
 */
export function CountingView({
  stocktake,
  lines,
  countedLines,
  totalLines,
  onCounted,
  onFinished,
}: CountingViewProps): ReactElement {
  const api = useApi();
  const [text, setText] = useState("");
  const [onlyUncounted, setOnlyUncounted] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [target, setTarget] = useState<CountTarget | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const needle = text.trim().toLowerCase();
  const visible = useMemo(
    () =>
      lines.filter(
        (line) =>
          (!onlyUncounted || line.counted === null) &&
          (needle === "" ||
            line.itemName.toLowerCase().includes(needle) ||
            line.itemReference.toLowerCase().includes(needle)),
      ),
    [lines, needle, onlyUncounted],
  );
  const shown = visible.slice(0, limit);
  const left = totalLines - countedLines;

  const save = async (item: CountTarget, quantity: string): Promise<void> => {
    const result = await api.setStocktakeCount(stocktake.id, item.itemId, quantity);
    onCounted(result.line, result.countedLines, result.totalLines);
    setTarget(null);
  };

  const finish = (): void => {
    setFinishing(true);
    setProblem(null);
    void api
      .finishStocktake(stocktake.id)
      .then(onFinished)
      .catch((caught: unknown) => {
        setProblem(asApiError(caught).message);
        setFinishing(false);
        setConfirming(false);
      });
  };

  const pickedFromSearch = (item: ItemSummaryView): void => {
    setAdding(false);
    const existing = lines.find((line) => line.itemId === item.id);
    setTarget({
      itemId: item.id,
      itemName: item.name,
      itemReference: item.reference,
      unit: item.unit,
      counted: existing?.counted ?? null,
    });
  };

  return (
    <Box>
      <Alert severity="info" sx={{ mb: 2 }}>
        Count what you can see, not what you expect. Normal work carries on while this is open: if
        stock is booked in or out after you have counted a part, the office will ask for it to be
        counted again.
      </Alert>

      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="baseline">
          <Typography sx={{ fontWeight: 800 }}>
            {countedLines} of {totalLines} counted
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {left === 0 ? "All counted" : `${left} to go`}
          </Typography>
        </Stack>
        <LinearProgress
          variant="determinate"
          value={totalLines === 0 ? 100 : (countedLines / totalLines) * 100}
          aria-label="Counting progress"
          sx={{ mt: 1, height: 8, borderRadius: 4 }}
        />
      </Paper>

      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ mb: 1.5 }}>
        <TextField
          fullWidth
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setLimit(PAGE);
          }}
          placeholder="Search this list"
          label="Search this list"
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchRounded />
                </InputAdornment>
              ),
            },
          }}
        />
        <FormControlLabel
          control={
            <Switch
              checked={onlyUncounted}
              onChange={(event) => {
                setOnlyUncounted(event.target.checked);
                setLimit(PAGE);
              }}
            />
          }
          label="Only parts not counted yet"
          sx={{ flexShrink: 0 }}
        />
      </Stack>

      {problem !== null && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {problem}
        </Alert>
      )}

      <Button
        variant="outlined"
        onClick={() => setAdding(true)}
        sx={{ mb: 1.5, minHeight: 48 }}
        fullWidth
      >
        Add a part that is not on the list
      </Button>

      <Box sx={{ mb: 2 }}>
        <Box component="ul" aria-label="Parts to count" sx={listPanelSx}>
          {shown.map((line) => (
            <Box
              component="li"
              key={line.itemId}
              sx={{ borderTop: 1, borderColor: "divider", "&:first-of-type": { borderTop: 0 } }}
            >
              <ButtonBase
                onClick={() => setTarget(line)}
                aria-label={`${line.itemName}, ${
                  line.counted === null ? "not counted" : `counted ${formatQuantity(line.counted)}`
                }. Tap to count.`}
                sx={{
                  display: "flex",
                  width: "100%",
                  textAlign: "left",
                  justifyContent: "space-between",
                  gap: 2,
                  p: 1.5,
                  minHeight: 64,
                }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700 }}>{line.itemName}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {line.itemReference} · {line.unit}
                  </Typography>
                </Box>
                <CountBox line={line} />
              </ButtonBase>
            </Box>
          ))}
          {visible.length === 0 && (
            <Typography color="text.secondary" sx={{ p: 2 }}>
              {lines.length === 0
                ? "The system says nothing is here. If you can see parts, add them below."
                : onlyUncounted && needle === ""
                  ? "Everything on the list has been counted."
                  : "Nothing on the list matches that."}
            </Typography>
          )}
        </Box>
        {visible.length > shown.length && (
          <Button fullWidth onClick={() => setLimit(limit + PAGE)} sx={{ minHeight: 48 }}>
            Show {Math.min(PAGE, visible.length - shown.length)} more
          </Button>
        )}
      </Box>

      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ mb: 2 }}>
        <Button
          variant="contained"
          size="large"
          disabled={countedLines === 0}
          onClick={() => (left > 0 ? setConfirming(true) : finish())}
          startIcon={finishing && !confirming ? <CircularProgress size={16} /> : undefined}
          sx={{ minHeight: 52 }}
        >
          Finish counting
        </Button>
        {countedLines === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ alignSelf: "center" }}>
            Count at least one part to finish.
          </Typography>
        )}
      </Stack>

      {target !== null && (
        <CountSheet
          target={target}
          onClose={() => setTarget(null)}
          onSave={(quantity) => save(target, quantity)}
        />
      )}
      {adding && <AddPartDialog onClose={() => setAdding(false)} onPicked={pickedFromSearch} />}
      {confirming && (
        <Dialog open onClose={finishing ? undefined : () => setConfirming(false)}>
          <DialogTitle>Finish with {left} not counted?</DialogTitle>
          <DialogContent>
            <Typography>
              {left === 1 ? "One part has" : `${left} parts have`} not been counted. A part nobody
              counted is left exactly as it is in stock: it is never treated as none here. To say
              none are there, tap the part and choose “None here”.
            </Typography>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button
              onClick={() => setConfirming(false)}
              disabled={finishing}
              sx={{ minHeight: 44 }}
            >
              Keep counting
            </Button>
            <Button
              variant="contained"
              onClick={finish}
              disabled={finishing}
              sx={{ minHeight: 44 }}
            >
              Finish counting
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  );
}

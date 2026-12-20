import {
  Alert,
  Box,
  Button,
  Checkbox,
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
import type { StocktakeDetailView, StocktakeLineView } from "@stockcontrol/contracts";
import { useMemo, useState, type ReactElement } from "react";

import { useApi } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { formatQuantity } from "../../components/DataStates";
import { usePhone } from "../../components/usePhone";
import { formatPounds } from "../../money";
import {
  byBiggestDifference,
  isPostable,
  verdictLabels,
  verdictOf,
  type LineVerdict,
} from "./stocktake-format";

const verdictColours: Readonly<
  Record<LineVerdict, "default" | "warning" | "error" | "success" | "info">
> = {
  notCounted: "default",
  moved: "error",
  matches: "success",
  short: "warning",
  over: "info",
  posted: "success",
};

const signed = (value: string): string => {
  const text = formatQuantity(value);
  return Number(value) > 0 ? `+${text}` : text;
};

interface ReviewViewProps {
  readonly stocktake: StocktakeDetailView;
  readonly onChanged: (detail: StocktakeDetailView, notice?: string) => void;
}

/**
 * The office's review. It is the only screen that shows what the ledger said,
 * and the only way a count reaches the ledger: each ticked difference becomes an
 * ordinary adjustment, and a line whose stock has moved since it was counted
 * cannot be ticked until it has been counted again.
 */
export function ReviewView({ stocktake, onChanged }: ReviewViewProps): ReactElement {
  const api = useApi();
  const phone = usePhone();
  const open = stocktake.status === "InReview";
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [showMatching, setShowMatching] = useState(false);
  const [posting, setPosting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const { differing, matching, others } = useMemo(() => {
    const sorted = [...stocktake.lines].sort(byBiggestDifference);

    return {
      differing: sorted.filter((line) =>
        ["short", "over", "moved", "posted"].includes(verdictOf(line)),
      ),
      matching: sorted.filter((line) => verdictOf(line) === "matches"),
      others: sorted.filter((line) => verdictOf(line) === "notCounted"),
    };
  }, [stocktake.lines]);

  const moved = stocktake.lines.filter((line) => verdictOf(line) === "moved");
  const ticked = differing.filter((line) => isPostable(line) && !unticked.has(line.itemId));

  const run = (action: () => Promise<StocktakeDetailView>, notice?: string): void => {
    setBusy(true);
    setProblem(null);
    action()
      .then((detail) => {
        setPosting(false);
        onChanged(detail, notice);
      })
      .catch((caught: unknown) => setProblem(asApiError(caught).message))
      .finally(() => setBusy(false));
  };

  const recount = (items: readonly StocktakeLineView[]): void =>
    run(
      () =>
        api.recountStocktake(
          stocktake.id,
          items.map((line) => line.itemId),
        ),
      `${items.length === 1 ? "That part is" : "Those parts are"} back on the count. ${stocktake.reference} is open for counting again.`,
    );

  const post = (): void =>
    run(
      () =>
        api.postStocktake(
          stocktake.id,
          ticked.map((line) => line.itemId),
          note.trim() === "" ? null : note.trim(),
        ),
      "Posted. Each difference is now an adjustment in the stock history.",
    );

  const toggle = (line: StocktakeLineView): void =>
    setUnticked((current) => {
      const next = new Set(current);
      if (next.has(line.itemId)) next.delete(line.itemId);
      else next.add(line.itemId);
      return next;
    });

  const rows = [...differing, ...(showMatching ? matching : []), ...(showMatching ? others : [])];

  const verdictChip = (line: StocktakeLineView): ReactElement => {
    const verdict = verdictOf(line);
    return <Chip size="small" color={verdictColours[verdict]} label={verdictLabels[verdict]} />;
  };

  const tick = (line: StocktakeLineView): ReactElement =>
    isPostable(line) && open ? (
      <Checkbox
        checked={!unticked.has(line.itemId)}
        onChange={() => toggle(line)}
        slotProps={{ input: { "aria-label": `Post the difference for ${line.itemName}` } }}
      />
    ) : (
      <Box sx={{ width: 42 }} />
    );

  return (
    <Box>
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Typography sx={{ fontWeight: 800 }}>
          {differing.length === 0
            ? "Everything counted matches the system."
            : `${differing.length} ${differing.length === 1 ? "difference" : "differences"}`}
          {stocktake.netValue !== null && differing.length > 0 && (
            <> · net {formatPounds(stocktake.netValue)}</>
          )}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {stocktake.countedLines} of {stocktake.totalLines} parts counted
          {stocktake.finishedByName !== null && <> · finished by {stocktake.finishedByName}</>}
          {stocktake.unpricedCount > 0 && (
            <> · {stocktake.unpricedCount} with no cost, so not valued</>
          )}
        </Typography>
      </Paper>

      {open && moved.length > 0 && (
        <Alert
          severity="warning"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" disabled={busy} onClick={() => recount(moved)}>
              Count {moved.length === 1 ? "it" : "them"} again
            </Button>
          }
        >
          {moved.length === 1 ? "1 part moved" : `${moved.length} parts moved`} after{" "}
          {moved.length === 1 ? "it was" : "they were"} counted, so{" "}
          {moved.length === 1 ? "it" : "they"} cannot be posted until counted again.
        </Alert>
      )}
      {open && !stocktake.canPost && (
        <Alert severity="info" sx={{ mb: 2 }}>
          You counted some of this yourself, so somebody else needs to post it. An Admin can post
          any count.
        </Alert>
      )}
      {problem !== null && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {problem}
        </Alert>
      )}

      {rows.length === 0 ? null : phone ? (
        <Paper variant="outlined" sx={{ mb: 2 }}>
          <Box component="ul" aria-label="Count differences" sx={{ listStyle: "none", m: 0, p: 0 }}>
            {rows.map((line) => (
              <Box
                component="li"
                key={line.itemId}
                sx={{
                  borderTop: 1,
                  borderColor: "divider",
                  "&:first-of-type": { borderTop: 0 },
                  p: 1.5,
                }}
              >
                <Stack direction="row" spacing={1} alignItems="flex-start">
                  {tick(line)}
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 700 }}>{line.itemName}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      Expected {formatQuantity(line.expected ?? "0")} · counted{" "}
                      {line.counted === null ? "—" : formatQuantity(line.counted)}
                      {line.difference !== null && Number(line.difference) !== 0 && (
                        <>
                          {" "}
                          · <strong>{signed(line.difference)}</strong>
                        </>
                      )}
                      {line.value !== null && <> · {formatPounds(line.value)}</>}
                    </Typography>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.75 }}>
                      {verdictChip(line)}
                      {open && line.counted !== null && !line.adjusted && (
                        <Button
                          size="small"
                          disabled={busy}
                          onClick={() => recount([line])}
                          sx={{ whiteSpace: "nowrap" }}
                        >
                          Count again
                        </Button>
                      )}
                    </Stack>
                  </Box>
                </Stack>
              </Box>
            ))}
          </Box>
        </Paper>
      ) : (
        <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
          <Table aria-label="Count differences" size="small">
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox" />
                <TableCell sx={{ minWidth: 220 }}>Part</TableCell>
                <TableCell align="right">Expected</TableCell>
                <TableCell align="right">Counted</TableCell>
                <TableCell align="right">Difference</TableCell>
                <TableCell align="right">Value</TableCell>
                <TableCell>State</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((line) => (
                <TableRow key={line.itemId} hover>
                  <TableCell padding="checkbox">{tick(line)}</TableCell>
                  <TableCell>
                    <Typography sx={{ fontWeight: 700 }}>{line.itemName}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {line.itemReference}
                    </Typography>
                  </TableCell>
                  <TableCell align="right">{formatQuantity(line.expected ?? "0")}</TableCell>
                  <TableCell align="right">
                    {line.counted === null ? "—" : formatQuantity(line.counted)}
                    {line.firstCounted !== null && (
                      <Typography variant="caption" color="text.secondary" display="block">
                        first counted {formatQuantity(line.firstCounted)}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800 }}>
                    {line.difference === null || Number(line.difference) === 0
                      ? "—"
                      : signed(line.difference)}
                  </TableCell>
                  <TableCell align="right">
                    {line.value === null ? "—" : formatPounds(line.value)}
                  </TableCell>
                  <TableCell>{verdictChip(line)}</TableCell>
                  <TableCell align="right">
                    {open && line.counted !== null && !line.adjusted && (
                      <Button
                        size="small"
                        disabled={busy}
                        onClick={() => recount([line])}
                        sx={{ whiteSpace: "nowrap" }}
                      >
                        Count again
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {(matching.length > 0 || others.length > 0) && (
        <Button onClick={() => setShowMatching((value) => !value)} sx={{ mb: 2, minHeight: 44 }}>
          {showMatching
            ? "Hide parts that match or were not counted"
            : `Show ${matching.length} that match and ${others.length} not counted`}
        </Button>
      )}

      {open && (
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
          <Button
            variant="contained"
            size="large"
            disabled={busy || !stocktake.canPost}
            onClick={() => setPosting(true)}
            sx={{ minHeight: 52 }}
          >
            {ticked.length === 0
              ? "Post with no adjustments"
              : `Post ${ticked.length} ${ticked.length === 1 ? "adjustment" : "adjustments"}`}
          </Button>
        </Stack>
      )}
      {stocktake.status === "Posted" && stocktake.note !== null && (
        <Typography color="text.secondary">Note: {stocktake.note}</Typography>
      )}

      {posting && (
        <Dialog open onClose={busy ? undefined : () => setPosting(false)} fullWidth maxWidth="sm">
          <DialogTitle>
            {ticked.length === 0
              ? "Close this count with no adjustments?"
              : `Post ${ticked.length} ${ticked.length === 1 ? "adjustment" : "adjustments"}?`}
          </DialogTitle>
          <DialogContent>
            <Typography sx={{ mb: 2 }}>
              {ticked.length === 0
                ? "Nothing will change in stock, and the count is closed."
                : "Each ticked part is set to the number counted, as an adjustment in the stock history with this count's reference. You can still correct a mistake later, but not delete it."}{" "}
              Parts you left unticked, and parts nobody counted, are not changed.
            </Typography>
            <TextField
              fullWidth
              label="Note (optional)"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              slotProps={{ htmlInput: { maxLength: 500 } }}
              helperText="Added to every adjustment, for example “year end count”."
            />
            {problem !== null && (
              <Alert severity="error" sx={{ mt: 2 }}>
                {problem}
              </Alert>
            )}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setPosting(false)} disabled={busy} sx={{ minHeight: 44 }}>
              Not yet
            </Button>
            <Button
              variant="contained"
              onClick={post}
              disabled={busy}
              startIcon={busy ? <CircularProgress size={16} /> : undefined}
              sx={{ minHeight: 44 }}
            >
              {ticked.length === 0 ? "Close the count" : "Post"}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  );
}

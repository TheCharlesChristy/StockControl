import { Box, Button, Chip, Paper, Stack, Typography } from "@mui/material";
import type { StockCaptureBatchView } from "@stockcontrol/contracts";
import { useCallback } from "react";
import type { ReactElement } from "react";

import { useApi, useResource } from "../../api/ApiContext";
import { ErrorState, LoadingRows } from "../../components/DataStates";
import { historyStatusText } from "./intakes";

export interface CompletedIntakeProps {
  readonly batchId: string;
  readonly name: string;
  readonly storeName: string | null;
  /** Starts another intake with the same name and store, and nothing in it. */
  readonly onStartFrom: () => void;
}

/** The server sends three decimals; "4.000" is "4", but "100" must stay "100". */
const trimQuantity = (quantity: string): string =>
  quantity.includes(".") ? quantity.replace(/\.?0+$/u, "") : quantity;

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

/**
 * A finished intake, for looking back at: what went into stock and when. It is
 * not editable, because the stock is already in; "Start a new intake from this"
 * is for the next delivery to the same place.
 */
export function CompletedIntake({
  batchId,
  name,
  storeName,
  onStartFrom,
}: CompletedIntakeProps): ReactElement {
  const api = useApi();
  const load = useCallback(
    (signal: AbortSignal) => api.getCaptureBatch(batchId, signal),
    [api, batchId],
  );
  const batch = useResource<StockCaptureBatchView>(load);

  if (batch.error !== undefined && batch.data === undefined) {
    return <ErrorState error={batch.error} onRetry={batch.reload} />;
  }
  if (batch.data === undefined) return <LoadingRows rows={3} label="Opening this intake" />;

  const { entries, committedEntryCount, closedAt } = batch.data;

  return (
    <Stack spacing={2}>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={0.5}>
          <Typography component="h2" variant="h3">
            {name}
          </Typography>
          <Typography color="text.secondary">
            {storeName === null ? "" : `Received into ${storeName} · `}
            {historyStatusText(committedEntryCount, closedAt)}
          </Typography>
        </Stack>
      </Paper>

      <Paper variant="outlined">
        <Stack
          component="ul"
          sx={{ listStyle: "none", m: 0, p: 0 }}
          divider={<Box sx={{ borderTop: 1, borderColor: "divider" }} />}
        >
          {entries.map((entry) => (
            <Stack
              component="li"
              key={`${entry.itemId}-${entry.committedAt}`}
              direction="row"
              spacing={1.5}
              alignItems="center"
              sx={{ p: 1.5 }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="subtitle2">{entry.name}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {entry.reference}
                </Typography>
              </Box>
              {entry.createdItem && <Chip size="small" label="New item" />}
              <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                {trimQuantity(entry.quantity)} {entry.unit}
              </Typography>
            </Stack>
          ))}
        </Stack>
        {committedEntryCount > entries.length && (
          <Typography variant="body2" color="text.secondary" sx={{ p: 1.5 }}>
            And {String(committedEntryCount - entries.length)} more{" "}
            {plural(committedEntryCount - entries.length, "item", "items")}.
          </Typography>
        )}
      </Paper>

      <Box>
        <Button variant="contained" size="large" onClick={onStartFrom}>
          Start a new intake from this
        </Button>
      </Box>
    </Stack>
  );
}

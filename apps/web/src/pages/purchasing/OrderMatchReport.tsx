import {
  Alert,
  Button,
  Chip,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import type { OrderMatchLineView, OrderMatchView } from "@stockcontrol/contracts";
import type { ReactElement } from "react";

import { formatQuantity } from "../../components/DataStates";
import { formatPounds } from "../../money";
import { flagColours, flagLabels } from "./invoice-format";

/**
 * What was ordered, what arrived and what the supplier charged for, side by
 * side. It is a report: nothing here books stock, changes a cost or marks
 * anything paid, because a difference is a question for the supplier.
 */
export function OrderMatchReport({
  match,
  onAddPack,
}: {
  readonly match: OrderMatchView;
  /** Offered when the invoice billed a pack the supplier's list does not have yet. */
  readonly onAddPack?: ((line: OrderMatchLineView) => void) | undefined;
}): ReactElement {
  const flagged = match.lines.filter((line) => line.flags.length > 0).length;
  const difference = match.difference;

  return (
    <Stack spacing={2}>
      <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 700 }}>
        Ordered, received and invoiced
      </Typography>
      {match.invoiceCount === 0 ? (
        <Typography color="text.secondary">
          Nothing has been invoiced against this order yet.
        </Typography>
      ) : (
        <>
          {flagged === 0 && match.unmatchedLines.length === 0 ? (
            <Alert severity="success">
              What was invoiced agrees with the order and what arrived.
            </Alert>
          ) : (
            <Alert severity="warning">
              {flagged > 0
                ? `${String(flagged)} ${flagged === 1 ? "part differs" : "parts differ"} between the order, the delivery and the invoice. `
                : ""}
              {match.unmatchedLines.length > 0
                ? `${String(match.unmatchedLines.length)} invoice ${match.unmatchedLines.length === 1 ? "line is" : "lines are"} not matched to a part on the order. `
                : ""}
              Ask the supplier before paying.
            </Alert>
          )}
          {match.includesUnchecked && (
            <Alert severity="info">
              Some of these figures have not been confirmed by a person yet, so treat them as a
              first look.
            </Alert>
          )}
        </>
      )}

      <TableContainer component={Paper} variant="outlined">
        <Table size="small" sx={{ minWidth: 520 }} aria-label={`Match for ${match.orderReference}`}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ minWidth: 200 }}>Part</TableCell>
              <TableCell align="right">Ordered</TableCell>
              <TableCell align="right">Received</TableCell>
              <TableCell align="right">Invoiced</TableCell>
              <TableCell align="right">Order price</TableCell>
              <TableCell align="right">Invoice price</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {match.lines.map((line) => (
              <TableRow key={line.orderLineId}>
                <TableCell>
                  <Typography sx={{ fontWeight: 700 }}>{line.itemName}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {line.itemReference}
                    {line.pack === null ? "" : ` · ${line.pack}`}
                  </Typography>
                  {/* Under the name, not in a column of its own: on a phone the column was off the edge, and the flags are the point. */}
                  {line.flags.length > 0 && (
                    <Stack
                      direction="row"
                      spacing={0.5}
                      useFlexGap
                      flexWrap="wrap"
                      sx={{ mt: 0.5 }}
                    >
                      {line.flags.map((flag) => (
                        <Chip
                          key={flag}
                          size="small"
                          color={flagColours[flag]}
                          label={flagLabels[flag]}
                        />
                      ))}
                    </Stack>
                  )}
                  {line.flags.includes("DifferentPack") && (
                    <Typography variant="caption" component="p" sx={{ mt: 0.5 }}>
                      {line.billedAsCode === null
                        ? "Billed in a pack that is not on the order."
                        : `Billed as ${line.billedAsCode}, which is not the pack ordered.`}
                      {onAddPack !== undefined && (
                        <Button size="small" sx={{ ml: 1 }} onClick={() => onAddPack(line)}>
                          Add this pack to the supplier
                        </Button>
                      )}
                    </Typography>
                  )}
                </TableCell>
                <TableCell align="right">{formatQuantity(line.ordered)}</TableCell>
                <TableCell align="right">{formatQuantity(line.received)}</TableCell>
                <TableCell align="right">{formatQuantity(line.invoiced)}</TableCell>
                <TableCell align="right">
                  {line.orderPrice === null ? "–" : formatPounds(line.orderPrice)}
                </TableCell>
                <TableCell align="right">
                  {line.invoicedPrice === null ? "–" : formatPounds(line.invoicedPrice)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>

      {match.unmatchedLines.length > 0 && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="overline" color="text.secondary">
            Invoice lines not matched to a part on the order
          </Typography>
          <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 2.5 }}>
            {match.unmatchedLines.map((line, index) => (
              <li key={`${line.invoiceId}-${String(index)}`}>
                {line.description}
                {line.lineTotal === null ? "" : ` · ${formatPounds(line.lineTotal)}`}
                {line.invoiceNumber === null ? "" : ` · invoice ${line.invoiceNumber}`}
              </li>
            ))}
          </Stack>
        </Paper>
      )}

      {match.invoicedValue !== null && (
        <Typography color="text.secondary">
          {match.receivedValue === null
            ? `Invoiced ${formatPounds(match.invoicedValue)} before VAT. The order has no prices to compare with.`
            : `Invoiced ${formatPounds(match.invoicedValue)} before VAT, against ${formatPounds(match.receivedValue)} of goods received at the order prices${
                difference === null || Number(difference) === 0
                  ? "."
                  : difference.startsWith("-")
                    ? `, so ${formatPounds(difference.slice(1))} less than has arrived.`
                    : `, so ${formatPounds(difference)} more than has arrived.`
              }`}
        </Typography>
      )}
    </Stack>
  );
}

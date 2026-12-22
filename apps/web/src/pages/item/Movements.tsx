import {
  Box,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import type { TransactionView } from "@stockcontrol/contracts";
import type { ReactElement } from "react";

import {
  formatAmount,
  formatTransactionTime,
  transactionKindLabels,
} from "../../components/DataStates";
import { PhoneList, PhoneListItem } from "../../components/PhoneList";
import { ShelfLabel } from "../../components/ShelfLabel";
import { usePhone } from "../../components/usePhone";

function Place({ code }: { readonly code: string | null }): ReactElement {
  return code === null ? (
    <Typography component="span" color="text.secondary">
      –
    </Typography>
  ) : (
    <ShelfLabel code={code} />
  );
}

/**
 * What a part has done lately. Where it left and where it went each have a
 * column of their own, so "where did it go" is read straight down the page
 * rather than picked out of a sentence on every line.
 */
export function Movements({
  transactions,
  unit,
  showWho,
}: {
  readonly transactions: readonly TransactionView[];
  readonly unit: string;
  readonly showWho: boolean;
}): ReactElement {
  const phone = usePhone();

  if (phone) {
    return (
      <PhoneList label="Last movements">
        {transactions.map((transaction) => (
          <PhoneListItem key={transaction.id}>
            <Box sx={{ px: 2, py: 1.5 }}>
              <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2 }}>
                <Typography sx={{ fontWeight: 700 }}>
                  {transactionKindLabels[transaction.kind]}
                </Typography>
                <Typography sx={{ fontSize: "1.25rem", fontWeight: 700, whiteSpace: "nowrap" }}>
                  {formatAmount(transaction.quantity, unit)}
                </Typography>
              </Box>
              <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.5, my: 0.75 }}>
                {(
                  [
                    ["From", transaction.fromLocationCode],
                    ["To", transaction.toLocationCode],
                  ] as const
                ).map(([word, code]) => (
                  <Box key={word} sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                    <Typography component="span" variant="body2" color="text.secondary">
                      {word}
                    </Typography>
                    <Place code={code} />
                  </Box>
                ))}
              </Box>
              <Typography variant="body2" color="text.secondary">
                {[
                  formatTransactionTime(transaction),
                  ...(showWho ? [transaction.actorName] : []),
                  ...(transaction.reason === null ? [] : [transaction.reason]),
                ].join(" · ")}
              </Typography>
            </Box>
          </PhoneListItem>
        ))}
      </PhoneList>
    );
  }

  return (
    <TableContainer>
      <Table aria-label="Last movements">
        <TableHead>
          <TableRow>
            <TableCell>What happened</TableCell>
            <TableCell>From</TableCell>
            <TableCell>To</TableCell>
            <TableCell align="right">How many</TableCell>
            <TableCell>When</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {transactions.map((transaction) => (
            <TableRow key={transaction.id}>
              <TableCell>
                <Typography sx={{ fontWeight: 700 }}>
                  {transactionKindLabels[transaction.kind]}
                </Typography>
                {transaction.reason !== null && (
                  <Typography variant="body2" color="text.secondary">
                    {transaction.reason}
                  </Typography>
                )}
              </TableCell>
              <TableCell>
                <Place code={transaction.fromLocationCode} />
              </TableCell>
              <TableCell>
                <Place code={transaction.toLocationCode} />
              </TableCell>
              <TableCell align="right" sx={{ fontWeight: 700 }}>
                {formatAmount(transaction.quantity, unit)}
              </TableCell>
              <TableCell>
                {formatTransactionTime(transaction)}
                {showWho && (
                  <Typography variant="body2" color="text.secondary">
                    {transaction.actorName}
                  </Typography>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

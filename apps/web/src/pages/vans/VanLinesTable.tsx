import {
  Box,
  Chip,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import type { VanLineView } from "@stockcontrol/contracts";
import type { ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { formatQuantity } from "../../components/DataStates";
import { PhoneList, PhoneListItem } from "../../components/PhoneList";
import { usePhone } from "../../components/usePhone";

function LevelChip({ line }: { readonly line: VanLineView }): ReactElement | null {
  if (line.level === null) return null;

  return line.belowLevel ? (
    <Chip
      size="small"
      color="warning"
      label={`Needs ${formatQuantity(line.shortfall)}`}
      aria-label={`Needs ${formatQuantity(line.shortfall)} more`}
    />
  ) : (
    <Chip size="small" variant="outlined" label="At level" />
  );
}

/** What a van holds against what it should hold, as a table or, on a phone, cards. */
export function VanLinesTable({ lines }: { readonly lines: readonly VanLineView[] }): ReactElement {
  const phone = usePhone();

  if (phone) {
    return (
      <Paper variant="outlined">
        <PhoneList label="Parts in this van">
          {lines.map((line) => (
            <PhoneListItem key={line.itemId}>
              <Box sx={{ p: 1.5 }}>
                <Typography
                  component={RouterLink}
                  to={`/inventory/${line.itemId}`}
                  sx={{ fontWeight: 700, color: "primary.main", textDecoration: "none" }}
                >
                  {line.itemName}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {line.itemReference} · has {formatQuantity(line.quantity)} {line.unit}
                  {line.level === null ? "" : ` · should hold ${formatQuantity(line.level)}`}
                </Typography>
                <Box sx={{ mt: 0.5 }}>
                  <LevelChip line={line} />
                </Box>
              </Box>
            </PhoneListItem>
          ))}
        </PhoneList>
      </Paper>
    );
  }

  return (
    <TableContainer component={Paper} variant="outlined">
      <Table size="small" aria-label="Parts in this van">
        <TableHead>
          <TableRow>
            <TableCell>Part</TableCell>
            <TableCell align="right">In the van</TableCell>
            <TableCell align="right">Should hold</TableCell>
            <TableCell />
          </TableRow>
        </TableHead>
        <TableBody>
          {lines.map((line) => (
            <TableRow key={line.itemId}>
              <TableCell>
                <Typography
                  component={RouterLink}
                  to={`/inventory/${line.itemId}`}
                  sx={{ fontWeight: 700, color: "primary.main", textDecoration: "none" }}
                >
                  {line.itemName}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {line.itemReference}
                </Typography>
              </TableCell>
              <TableCell align="right">
                {formatQuantity(line.quantity)} {line.unit}
              </TableCell>
              <TableCell align="right">
                {line.level === null ? "—" : `${formatQuantity(line.level)} ${line.unit}`}
              </TableCell>
              <TableCell align="right">
                <LevelChip line={line} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

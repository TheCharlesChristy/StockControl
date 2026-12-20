import FileDownloadRounded from "@mui/icons-material/FileDownloadRounded";
import PrintRounded from "@mui/icons-material/PrintRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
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
import type { JobCostingView } from "@stockcontrol/contracts";
import type { ReactElement } from "react";

import { formatQuantity, StatTile, StatTileGrid } from "../../components/DataStates";
import { downloadCsv, toCsv } from "../../csv";
import { formatPounds } from "../../money";

/**
 * Materials only. The server sends null to an engineer, and this is not rendered
 * then: hiding it is presentation, the server is what withholds the numbers.
 */
export function JobCosting({
  costing,
  jobNumber,
}: {
  readonly costing: JobCostingView;
  readonly jobNumber: string;
}): ReactElement {
  const exportCsv = (): void => {
    downloadCsv(
      `${jobNumber}-materials.csv`,
      toCsv(
        ["Item", "Name", "Unit", "Quantity", "Unit cost (GBP)", "Cost (GBP)"],
        costing.lines.map((line) => [
          line.itemReference,
          line.itemName,
          line.unit,
          formatQuantity(line.quantity),
          line.unitCost ?? "",
          line.cost ?? "",
        ]),
      ),
    );
  };

  return (
    <Stack spacing={2} data-help-target="job-costing" className="print-report">
      <StatTileGrid>
        <StatTile label="Materials used" value={formatPounds(costing.materialsUsed)} />
        <StatTile
          label="Still on site"
          value={formatPounds(costing.stillOnSite)}
          caption="At today's cost"
        />
        <StatTile
          label={costing.partsWithoutCost === 1 ? "Part with no cost" : "Parts with no cost"}
          value={String(costing.partsWithoutCost)}
          tone={costing.partsWithoutCost > 0 ? "warning" : "neutral"}
        />
      </StatTileGrid>

      <Paper variant="outlined">
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          sx={{ px: 2.5, py: 2 }}
          spacing={1}
        >
          <Typography variant="h3" component="h2">
            Materials cost
          </Typography>
          <Stack direction="row" spacing={1} className="no-print">
            <Button
              size="small"
              startIcon={<FileDownloadRounded />}
              onClick={exportCsv}
              disabled={costing.lines.length === 0}
            >
              Download CSV
            </Button>
            <Button size="small" startIcon={<PrintRounded />} onClick={() => window.print()}>
              Print
            </Button>
          </Stack>
        </Stack>
        <Divider />
        {costing.lines.length === 0 ? (
          <Box sx={{ px: 2.5, py: 3 }}>
            <Typography color="text.secondary">Nothing has been used on this job yet.</Typography>
          </Box>
        ) : (
          <TableContainer>
            <Table size="small" aria-label="Materials used on this job">
              <TableHead>
                <TableRow>
                  <TableCell>Item</TableCell>
                  <TableCell align="right">Used</TableCell>
                  <TableCell align="right">Unit cost</TableCell>
                  <TableCell align="right">Cost</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {costing.lines.map((line) => (
                  <TableRow key={line.itemId}>
                    <TableCell>
                      <Typography sx={{ fontWeight: 600 }}>{line.itemName}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {line.itemReference}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      {formatQuantity(line.quantity)} {line.unit}
                    </TableCell>
                    <TableCell align="right">
                      {line.unitCost === null ? (
                        <Chip size="small" color="warning" label="No cost yet" />
                      ) : (
                        formatPounds(line.unitCost)
                      )}
                    </TableCell>
                    <TableCell align="right">
                      {line.cost === null ? "-" : formatPounds(line.cost)}
                      {line.missingCost && line.cost !== null && (
                        <Chip
                          size="small"
                          color="warning"
                          label="Some had no cost"
                          sx={{ ml: 1 }}
                        />
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>

      {costing.partsWithoutCost > 0 && (
        <Alert severity="warning">
          Parts with no cost are not counted as free, so the total is short. Set a usual cost on the
          item and later jobs will include it.
        </Alert>
      )}
    </Stack>
  );
}

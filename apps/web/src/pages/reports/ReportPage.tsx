import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import FileDownloadRounded from "@mui/icons-material/FileDownloadRounded";
import PrintRounded from "@mui/icons-material/PrintRounded";
import {
  Alert,
  Box,
  Button,
  IconButton,
  MenuItem,
  Pagination,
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
import type { ReportColumn, ReportId, ReportView } from "@stockcontrol/contracts";
import { reportIds } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { Link as RouterLink, useParams } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import {
  EmptyState,
  ErrorState,
  formatDate,
  formatQuantity,
  LoadingRows,
  PageHeader,
} from "../../components/DataStates";
import { downloadCsv, toCsv } from "../../csv";
import { formatPounds } from "../../money";

/* Reports are built whole on the server (totals, CSV and print need every row), but a
   20,000-row Movements table in the page froze phones and made a 100,000 px scroll. */
const PAGE_SIZE = 50;

const DATED: ReadonlySet<ReportId> = new Set(["job-materials", "usage", "movements"]);

function show(column: ReportColumn, value: string): string {
  if (value === "") return column.kind === "money" ? "–" : "";

  switch (column.kind) {
    case "money":
      return formatPounds(value);
    case "quantity":
      return formatQuantity(value);
    case "date":
      return formatDate(value);
    case "text":
      return value;
  }
}

/** The CSV carries the plain values, with the totals as its last row, so a spreadsheet can re-add it. */
function csvOf(report: ReportView): string {
  return toCsv(
    report.columns.map((column) => column.label),
    report.totals === null ? report.rows : [...report.rows, report.totals],
  );
}

/* Keyed by report so paging and "show all" never carry over from one report to the next. */
export function ReportPage(): ReactElement {
  const { reportId = "" } = useParams<{ reportId: string }>();

  return <ReportBody key={reportId} />;
}

function ReportBody(): ReactElement {
  const api = useApi();
  const { reportId = "" } = useParams<{ reportId: string }>();
  const id = reportIds.find((candidate) => candidate === reportId);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [locationId, setLocationId] = useState("");
  const [page, setPage] = useState(1);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(
    async (signal: AbortSignal): Promise<ReportView> => {
      if (id === undefined) throw new Error("unknown report");

      return api.runReport(
        id,
        {
          ...(DATED.has(id) && from !== "" ? { from } : {}),
          ...(DATED.has(id) && to !== "" ? { to } : {}),
          ...(id === "stock-value" && locationId !== "" ? { locationId } : {}),
        },
        signal,
      );
    },
    [api, id, from, to, locationId],
  );
  const result = useResource(load);
  const loadPlaces = useCallback(
    async (signal: AbortSignal) =>
      (await api.listLocations(signal)).locations
        .filter((place) => place.kind !== "JobSite")
        .sort((left, right) => left.code.localeCompare(right.code)),
    [api],
  );
  const places = useResource(loadPlaces);

  if (id === undefined) {
    return (
      <EmptyState
        title="That report does not exist"
        description="Go back to the list and choose one."
        action={
          <Button component={RouterLink} to="/reports">
            All reports
          </Button>
        }
      />
    );
  }

  const report = result.data;
  const dated = DATED.has(id);
  const pageCount = report === undefined ? 1 : Math.ceil(report.rows.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pageCount, 1));
  const paged = report !== undefined && report.rows.length > PAGE_SIZE && !showAll;
  const visibleRows =
    report === undefined
      ? []
      : paged
        ? report.rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)
        : report.rows;
  const firstShown = (current - 1) * PAGE_SIZE;

  return (
    <Box className="print-report">
      <PageHeader
        eyebrow="Reports"
        title={report?.title ?? "Report"}
        description={report?.description}
        leading={
          <IconButton component={RouterLink} to="/reports" aria-label="Back to reports">
            <ArrowBackRounded />
          </IconButton>
        }
        actions={
          report === undefined ? undefined : (
            <Stack direction="row" spacing={1}>
              <Button
                startIcon={<FileDownloadRounded />}
                onClick={() =>
                  downloadCsv(
                    `${report.id}${report.from === null ? "" : `-${report.from}-to-${report.to ?? ""}`}.csv`,
                    csvOf(report),
                  )
                }
                disabled={report.rows.length === 0}
              >
                Download CSV
              </Button>
              <Button
                startIcon={<PrintRounded />}
                onClick={() => {
                  const wasShowingAll = showAll;

                  /*
                   * A printout must carry every row, not just the page on screen. Paging
                   * comes back when printing ends, so a phone is not left holding a
                   * 20,000-row table. It waits for the browser's own "afterprint" rather
                   * than for print() to return, because some phones return at once and
                   * would lose the rows before the preview is drawn.
                   */
                  flushSync(() => setShowAll(true));
                  window.addEventListener("afterprint", () => setShowAll(wasShowingAll), {
                    once: true,
                  });
                  window.print();
                }}
              >
                Print
              </Button>
            </Stack>
          )
        }
      />

      {(dated || id === "stock-value") && (
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={2}
          sx={{ mb: 3 }}
          className="no-print"
        >
          {dated && (
            <>
              <TextField
                label="From"
                type="date"
                size="small"
                value={from === "" ? (report?.from ?? "") : from}
                onChange={(event) => {
                  setFrom(event.target.value);
                  setPage(1);
                }}
                slotProps={{ inputLabel: { shrink: true } }}
              />
              <TextField
                label="To"
                type="date"
                size="small"
                value={to === "" ? (report?.to ?? "") : to}
                onChange={(event) => {
                  setTo(event.target.value);
                  setPage(1);
                }}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </>
          )}
          {id === "stock-value" && (
            <TextField
              select
              size="small"
              label="Location"
              value={locationId}
              onChange={(event) => {
                setLocationId(event.target.value);
                setPage(1);
              }}
              sx={{ minWidth: 240 }}
            >
              <MenuItem value="">All stores and vans</MenuItem>
              {(places.data ?? []).map((place) => (
                <MenuItem key={place.id} value={place.id}>
                  {place.code} · {place.name}
                </MenuItem>
              ))}
            </TextField>
          )}
        </Stack>
      )}

      {report !== undefined && report.from !== null && (
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          {formatDate(report.from)} to {formatDate(report.to ?? report.from)}
        </Typography>
      )}

      {result.status === "loading" && report === undefined && (
        <LoadingRows rows={6} label="Building the report" />
      )}
      {result.status === "error" && result.error !== undefined && (
        <ErrorState error={result.error} onRetry={result.reload} />
      )}
      {report !== undefined && (
        <Stack spacing={2}>
          {report.truncated && (
            <Alert severity="warning">
              This table is not complete. {report.notes[0] ?? "Choose a shorter period."}
            </Alert>
          )}
          {report.notes
            .filter((note) => !report.truncated || note !== report.notes[0])
            .map((note) => (
              <Alert key={note} severity="info">
                {note}
              </Alert>
            ))}
          {report.rows.length === 0 ? (
            <EmptyState
              title="Nothing to show"
              description="No rows match. Try other dates, or come back once there is something to report."
            />
          ) : (
            <TableContainer component={Paper} variant="outlined">
              <Table size="small" aria-label={report.title}>
                <TableHead>
                  <TableRow>
                    {report.columns.map((column) => (
                      <TableCell
                        key={column.key}
                        align={column.kind === "text" || column.kind === "date" ? "left" : "right"}
                      >
                        {column.label}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {visibleRows.map((row, index) => (
                    <TableRow key={`${row.join("|")}#${String(firstShown + index)}`} hover>
                      {report.columns.map((column, position) => (
                        <TableCell
                          key={column.key}
                          align={
                            column.kind === "text" || column.kind === "date" ? "left" : "right"
                          }
                        >
                          {show(column, row[position] ?? "")}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                  {report.totals !== null && (
                    <TableRow>
                      {report.columns.map((column, position) => (
                        <TableCell
                          key={column.key}
                          align={
                            column.kind === "text" || column.kind === "date" ? "left" : "right"
                          }
                          sx={{ fontWeight: 800 }}
                        >
                          {show(column, report.totals?.[position] ?? "")}
                        </TableCell>
                      ))}
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {report.rows.length > PAGE_SIZE && (
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1}
              alignItems="center"
              justifyContent="space-between"
              className="no-print"
            >
              <Typography color="text.secondary" variant="body2">
                {paged
                  ? `Showing ${String(firstShown + 1)} to ${String(Math.min(firstShown + PAGE_SIZE, report.rows.length))} of ${String(report.rows.length)} rows`
                  : `Showing all ${String(report.rows.length)} rows`}
              </Typography>
              {paged && (
                <Pagination
                  page={current}
                  count={pageCount}
                  onChange={(_event, next) => setPage(next)}
                  color="primary"
                  siblingCount={0}
                />
              )}
              <Button onClick={() => setShowAll((all) => !all)}>
                {paged ? "Show all rows" : "Show 50 at a time"}
              </Button>
            </Stack>
          )}
        </Stack>
      )}
    </Box>
  );
}

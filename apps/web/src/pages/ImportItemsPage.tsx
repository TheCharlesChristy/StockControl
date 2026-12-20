import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import FileDownloadRounded from "@mui/icons-material/FileDownloadRounded";
import UploadFileRounded from "@mui/icons-material/UploadFileRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  IconButton,
  List,
  ListItem,
  ListItemText,
  Paper,
  Stack,
  Step,
  StepLabel,
  Stepper,
  Typography,
} from "@mui/material";
import {
  itemImportColumns,
  type ImportRowView,
  type ItemImportPreview,
  type ItemImportResult,
} from "@stockcontrol/contracts";
import { useRef, useState, type ChangeEvent, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { ApiError } from "../api/ApiClient";
import { useApi } from "../api/ApiContext";
import { decodeCsvBytes } from "../csv-decode";
import { useCapability } from "../auth/useCapability";
import { downloadCsv, toCsv } from "../csv";
import { PageHeader } from "../components/DataStates";

/** How many rows needing attention are listed before the rest are left to the download. */
const SHOWN_ISSUES = 25;

const TEMPLATE_EXAMPLE_ROWS: readonly (readonly string[])[] = [
  ["15mm copper elbow", "ea", "CE-15", "", "20", "Main store", "120"],
  ["Flux 100g", "ea", "FX-100", "5012345678900", "", "", ""],
];

function downloadTemplate(): void {
  downloadCsv("stockcontrol-items-template.csv", toCsv(itemImportColumns, TEMPLATE_EXAMPLE_ROWS));
}

function downloadRowsNeedingAttention(rows: readonly ImportRowView[]): void {
  downloadCsv(
    "stockcontrol-import-rows-to-fix.csv",
    toCsv(
      ["Row", "Name", "Part number", "Location", "Opening quantity", "What to fix"],
      rows.map((row) => [
        String(row.row),
        row.name,
        row.partNumber ?? "",
        row.locationName ?? "",
        row.openingQuantity ?? "",
        row.reason ?? "",
      ]),
    ),
  );
}

function plainMessage(caught: unknown): string {
  return caught instanceof ApiError ? caught.message : "Could not reach StockControl.";
}

function Count({
  value,
  label,
  warn,
}: {
  readonly value: number;
  readonly label: string;
  readonly warn?: boolean;
}): ReactElement {
  return (
    <Paper variant="outlined" sx={{ px: 2, py: 1.5, flex: 1, minWidth: 130 }}>
      <Typography
        variant="h3"
        component="p"
        color={warn === true && value > 0 ? "warning.main" : "text.primary"}
      >
        {value}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
    </Paper>
  );
}

export function ImportItemsPage(): ReactElement {
  const api = useApi();
  const canManageCatalogue = useCapability("manageCatalogue");
  const canManageStock = useCapability("manageStock");
  const canImport = canManageCatalogue && canManageStock;
  const picker = useRef<HTMLInputElement>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<ItemImportPreview | null>(null);
  const [result, setResult] = useState<ItemImportResult | null>(null);
  const [busy, setBusy] = useState<"reading" | "importing" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const step = result !== null ? 2 : preview !== null ? 1 : 0;

  if (!canImport) {
    return (
      <Alert severity="warning">
        Importing a parts list needs permission to manage the catalogue and stock. Ask an Office or
        Admin user.
      </Alert>
    );
  }

  const handleFile = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;

    setProblem(null);
    setBusy("reading");
    setFileName(file.name);

    void file
      .arrayBuffer()
      .then(decodeCsvBytes)
      .then(async (text) => {
        setCsv(text);
        setPreview(await api.previewItemImport(text));
      })
      .catch((caught: unknown) => setProblem(plainMessage(caught)))
      .finally(() => setBusy(null));
  };

  const handleImport = (): void => {
    if (csv === null) return;

    setProblem(null);
    setBusy("importing");

    void api
      .importItems(csv)
      .then(setResult)
      .catch((caught: unknown) => setProblem(plainMessage(caught)))
      .finally(() => setBusy(null));
  };

  const startAgain = (): void => {
    setCsv(null);
    setPreview(null);
    setResult(null);
    setProblem(null);
    setFileName("");
  };

  const needAttention =
    preview?.rows.filter((row) => row.outcome !== "Ready") ?? ([] as readonly ImportRowView[]);

  return (
    <Box>
      <PageHeader
        eyebrow="Inventory"
        title="Import your parts list"
        description="Add many items at once from a spreadsheet. You will see exactly what will happen before anything is saved."
        leading={
          <IconButton component={RouterLink} to="/inventory" aria-label="Back to inventory">
            <ArrowBackRounded />
          </IconButton>
        }
      />

      <Stepper activeStep={step} sx={{ mb: 3 }}>
        {["Choose a file", "Check it", "Done"].map((label) => (
          <Step key={label}>
            <StepLabel>{label}</StepLabel>
          </Step>
        ))}
      </Stepper>

      {problem !== null && (
        <Alert severity="error" sx={{ mb: 2 }} role="alert">
          {problem}
        </Alert>
      )}

      <input
        ref={picker}
        type="file"
        accept=".csv,.txt,text/csv,text/plain"
        hidden
        onChange={handleFile}
        data-testid="import-file"
      />

      {step === 0 && (
        <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
          <Stack spacing={2.5}>
            <Typography>
              Save your spreadsheet as a CSV file (in Excel, File, Save As, CSV) and choose it here.
              The first row names the columns. Only <strong>Name</strong> is required.
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Columns we read: {itemImportColumns.join(", ")}. A location must already exist on the
              map, written as its name or code. An opening quantity is added to that location as
              stock received. Parts that are already in your catalogue are skipped, never changed.
            </Typography>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
              <Button
                variant="contained"
                startIcon={
                  busy === "reading" ? (
                    <CircularProgress size={18} color="inherit" />
                  ) : (
                    <UploadFileRounded />
                  )
                }
                disabled={busy !== null}
                onClick={() => picker.current?.click()}
                sx={{ minHeight: 44 }}
              >
                {busy === "reading" ? "Checking the file…" : "Choose a CSV file"}
              </Button>
              <Button
                variant="outlined"
                startIcon={<FileDownloadRounded />}
                onClick={downloadTemplate}
                sx={{ minHeight: 44 }}
              >
                Download the template
              </Button>
            </Stack>
          </Stack>
        </Paper>
      )}

      {step === 1 && preview !== null && (
        <Stack spacing={2.5}>
          {preview.fileProblem !== null ? (
            <Alert
              severity="error"
              action={
                <Button color="inherit" onClick={startAgain} sx={{ minHeight: 44 }}>
                  Choose another file
                </Button>
              }
            >
              {preview.fileProblem}
            </Alert>
          ) : (
            <>
              <Typography color="text.secondary">
                Checked <strong>{fileName}</strong>. Nothing has been saved yet.
              </Typography>
              <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap">
                <Count
                  value={preview.ready}
                  label={preview.ready === 1 ? "item ready to add" : "items ready to add"}
                />
                <Count value={preview.withOpeningQuantity} label="with opening quantities" />
                <Count value={preview.skipped} label="already there, skipped" />
                <Count value={preview.problems} label="need a look" warn />
              </Stack>

              {needAttention.length > 0 && (
                <Paper variant="outlined">
                  <Stack
                    direction="row"
                    alignItems="center"
                    justifyContent="space-between"
                    spacing={1}
                    sx={{ px: 2, py: 1.5 }}
                  >
                    <Typography variant="h3" component="h2">
                      Rows left out
                    </Typography>
                    <Button
                      size="small"
                      startIcon={<FileDownloadRounded />}
                      onClick={() => downloadRowsNeedingAttention(needAttention)}
                      sx={{ minHeight: 44 }}
                    >
                      Download these {needAttention.length}
                    </Button>
                  </Stack>
                  <Divider />
                  <List disablePadding>
                    {needAttention.slice(0, SHOWN_ISSUES).map((row) => (
                      <ListItem key={row.row} divider sx={{ alignItems: "flex-start" }}>
                        <ListItemText
                          primary={`Row ${String(row.row)}${row.name === "" ? "" : `: ${row.name}`}`}
                          secondary={row.reason}
                        />
                        <Chip
                          size="small"
                          label={row.outcome === "Skipped" ? "Skipped" : "Needs a look"}
                          color={row.outcome === "Skipped" ? "default" : "warning"}
                        />
                      </ListItem>
                    ))}
                  </List>
                  {needAttention.length > SHOWN_ISSUES && (
                    <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1.5 }}>
                      and {needAttention.length - SHOWN_ISSUES} more. Download the list to see them
                      all.
                    </Typography>
                  )}
                </Paper>
              )}

              {preview.ready === 0 && (
                <Alert severity="info">
                  There is nothing new to add from this file. Fix the rows above in your spreadsheet
                  and choose it again.
                </Alert>
              )}

              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                <Button
                  variant="contained"
                  disabled={preview.ready === 0 || busy !== null}
                  onClick={handleImport}
                  startIcon={
                    busy === "importing" ? <CircularProgress size={18} color="inherit" /> : null
                  }
                  sx={{ minHeight: 44 }}
                >
                  {busy === "importing"
                    ? "Importing…"
                    : `Import ${String(preview.ready)} ${preview.ready === 1 ? "item" : "items"}`}
                </Button>
                <Button onClick={startAgain} disabled={busy !== null} sx={{ minHeight: 44 }}>
                  Choose a different file
                </Button>
              </Stack>
              {preview.problems + preview.skipped > 0 && (
                <Typography variant="body2" color="text.secondary">
                  Rows that need a look are left out, and the rest are imported together or not at
                  all.
                </Typography>
              )}
            </>
          )}
        </Stack>
      )}

      {step === 2 && result !== null && (
        <Stack spacing={2}>
          <Alert severity="success">
            {result.created} {result.created === 1 ? "item was" : "items were"} added
            {result.openingQuantities > 0
              ? `, ${String(result.openingQuantities)} with an opening quantity`
              : ""}
            .
            {result.skipped + result.problems > 0
              ? ` ${String(result.skipped + result.problems)} ${result.skipped + result.problems === 1 ? "row was" : "rows were"} left out.`
              : ""}
          </Alert>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
            <Button
              component={RouterLink}
              to="/inventory"
              variant="contained"
              sx={{ minHeight: 44 }}
            >
              See your inventory
            </Button>
            <Button onClick={startAgain} sx={{ minHeight: 44 }}>
              Import another file
            </Button>
          </Stack>
        </Stack>
      )}
    </Box>
  );
}

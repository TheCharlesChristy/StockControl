import AutoAwesomeRounded from "@mui/icons-material/AutoAwesomeRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import FileDownloadRounded from "@mui/icons-material/FileDownloadRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type {
  InvoiceDetailView,
  InvoiceLineInput,
  InvoicePaymentStatus,
  OrderMatchLineView,
  ReadInvoiceResponse,
} from "@stockcontrol/contracts";
import { invoicePaymentStatuses } from "@stockcontrol/contracts";
import { useCallback, useRef, useState, type ChangeEvent, type ReactElement } from "react";
import { useParams } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import {
  ErrorState,
  formatDateTime,
  formatQuantity,
  LoadingRows,
  PageHeader,
} from "../../components/DataStates";
import { evenOnPhoneSx, SAME_WIDTH } from "../../components/even-buttons";
import { formatPounds } from "../../money";
import {
  INVOICE_FILE_ACCEPT,
  paymentColours,
  paymentLabels,
  readInvoiceFile,
} from "./invoice-format";
import { OrderMatchReport } from "./OrderMatchReport";
import { PackDialog } from "./PackDialog";
import { BackLink } from "../../layout/PageChrome";

/** "4.5000" reads as "4.50" in a box, and "10.000" as "10". */
const money = (value: string | null): string => {
  if (value === null) return "";
  const [whole = "0", fraction = ""] = value.split(".");
  const trimmed = fraction.replace(/0+$/u, "");
  return `${whole}.${trimmed.padEnd(2, "0")}`;
};

interface LineDraft {
  readonly key: string;
  readonly description: string;
  readonly supplierReference: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly lineTotal: string;
  readonly orderLineId: string;
}

const draftsOf = (invoice: InvoiceDetailView): readonly LineDraft[] =>
  invoice.lines.map((line) => ({
    key: line.id,
    description: line.description,
    supplierReference: line.supplierReference ?? "",
    quantity: line.quantity === null ? "" : formatQuantity(line.quantity),
    unitPrice: money(line.unitPrice),
    lineTotal: money(line.lineTotal),
    orderLineId: line.orderLineId ?? "",
  }));

const lineInputs = (drafts: readonly LineDraft[]): readonly InvoiceLineInput[] =>
  drafts.map((line) => ({
    description: line.description,
    supplierReference: line.supplierReference,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    lineTotal: line.lineTotal,
    orderLineId: line.orderLineId === "" ? null : line.orderLineId,
  }));

/**
 * What has arrived and not yet been invoiced, as invoice lines at the order's
 * prices, so typing an invoice in starts from the delivery and only the
 * differences need changing. Quantities and prices are already in the terms the
 * supplier writes them (packs on a pack line, units otherwise).
 */
const linesFromDelivery = (invoice: InvoiceDetailView): readonly LineDraft[] =>
  invoice.match.lines.flatMap((line) => {
    const outstanding = Number(line.received) - Number(line.invoiced);
    if (outstanding <= 0) return [];
    const price = line.orderPrice === null ? null : Number(line.orderPrice);
    return [
      {
        key: `delivery-${line.orderLineId}`,
        description: line.pack === null ? line.itemName : `${line.itemName}, ${line.pack}`,
        supplierReference: "",
        quantity: formatQuantity(String(outstanding)),
        unitPrice: price === null ? "" : price.toFixed(2),
        lineTotal: price === null ? "" : (Math.round(outstanding * price * 100) / 100).toFixed(2),
        orderLineId: line.orderLineId,
      },
    ];
  });

export function InvoicePage(): ReactElement {
  const api = useApi();
  const { invoiceId = "" } = useParams<{ invoiceId: string }>();
  const load = useCallback(
    (signal: AbortSignal) => api.getInvoice(invoiceId, signal),
    [api, invoiceId],
  );
  const invoice = useResource(load);
  const loadStatus = useCallback((signal: AbortSignal) => api.aiStatus(signal), [api]);
  const ai = useResource(loadStatus);
  const [replacement, setReplacement] = useState<InvoiceDetailView | null>(null);
  const [reading, setReading] = useState<ReadInvoiceResponse | null>(null);

  const data = replacement?.id === invoiceId ? replacement : invoice.data;

  return (
    <Box>
      {invoice.status === "loading" && data === undefined && (
        <LoadingRows rows={5} label="Loading the invoice" />
      )}
      {invoice.status === "error" && invoice.error !== undefined && data === undefined && (
        <ErrorState error={invoice.error} onRetry={invoice.reload} />
      )}
      {data !== undefined && (
        <InvoiceEditor
          key={data.id}
          invoice={data}
          aiEnabled={ai.data?.enabled ?? false}
          aiHost={ai.data?.providerHost ?? null}
          aiLoaded={ai.data !== undefined}
          reading={reading}
          onChange={setReplacement}
          onRead={(result) => {
            setReading(result);
            setReplacement(result.invoice);
          }}
        />
      )}
    </Box>
  );
}

function InvoiceEditor({
  invoice,
  aiEnabled,
  aiHost,
  aiLoaded,
  reading,
  onChange,
  onRead,
}: {
  readonly invoice: InvoiceDetailView;
  readonly aiEnabled: boolean;
  readonly aiHost: string | null;
  readonly aiLoaded: boolean;
  readonly reading: ReadInvoiceResponse | null;
  readonly onChange: (invoice: InvoiceDetailView) => void;
  readonly onRead: (result: ReadInvoiceResponse) => void;
}): ReactElement {
  const api = useApi();
  const [busy, setBusy] = useState<"read" | "save" | "pay" | "price" | "attach" | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [number, setNumber] = useState(invoice.invoiceNumber ?? "");
  const [date, setDate] = useState(invoice.invoiceDate ?? "");
  const [due, setDue] = useState(invoice.dueOn ?? "");
  const [net, setNet] = useState(money(invoice.netTotal));
  const [vat, setVat] = useState(money(invoice.vatTotal));
  const [gross, setGross] = useState(money(invoice.grossTotal));
  const [note, setNote] = useState(invoice.note ?? "");
  const [lines, setLines] = useState<readonly LineDraft[]>(draftsOf(invoice));
  const [status, setStatus] = useState<InvoicePaymentStatus>(invoice.paymentStatus);
  const [paidAmount, setPaidAmount] = useState(money(invoice.paidAmount));
  const [paidOn, setPaidOn] = useState(invoice.paidOn ?? "");
  const [addingPack, setAddingPack] = useState<OrderMatchLineView | null>(null);

  /** Puts what the server now holds back into the boxes, once a save or a read has changed it. */
  const adopt = (next: InvoiceDetailView): void => {
    setNumber(next.invoiceNumber ?? "");
    setDate(next.invoiceDate ?? "");
    setDue(next.dueOn ?? "");
    setNet(money(next.netTotal));
    setVat(money(next.vatTotal));
    setGross(money(next.grossTotal));
    setNote(next.note ?? "");
    setLines(draftsOf(next));
  };

  const locked = invoice.checked || invoice.paymentStatus === "Void";
  const hasFile = invoice.fileUrl !== null;
  const isPdf = invoice.mediaType === "application/pdf";
  const fromDelivery = linesFromDelivery(invoice);

  const attempt = (kind: typeof busy, work: () => Promise<void>): void => {
    setBusy(kind);
    setProblem(null);
    setSaved(null);
    void work()
      .catch((caught: unknown) => setProblem(asApiError(caught).message))
      .finally(() => setBusy(null));
  };

  const save = (checked?: boolean): void =>
    attempt("save", async () => {
      const next = await api.updateInvoice(invoice.id, {
        ...(locked && checked !== false
          ? { note }
          : {
              invoiceNumber: number,
              invoiceDate: date,
              dueOn: due,
              netTotal: net,
              vatTotal: vat,
              grossTotal: gross,
              note,
              lines: lineInputs(lines),
            }),
        ...(checked === undefined ? {} : { checked }),
      });
      onChange(next);
      adopt(next);
      setSaved(
        checked === true
          ? "Marked as checked."
          : checked === false
            ? "Marked as not checked. You can change the figures now."
            : "Saved.",
      );
    });

  const read = (): void =>
    attempt("read", async () => {
      const result = await api.readInvoice(invoice.id);
      onRead(result);
      adopt(result.invoice);
    });

  const attach = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    attempt("attach", async () => {
      const next = await api.attachInvoiceFile(invoice.id, await readInvoiceFile(file));
      /* Only the document changed; what has been typed and not saved stays in the boxes. */
      onChange(next);
      setSaved("The document has been added.");
    });
  };

  const pay = (): void =>
    attempt("pay", async () => {
      onChange(
        await api.setInvoicePayment(invoice.id, {
          paymentStatus: status,
          paidAmount,
          paidOn,
        }),
      );
      setSaved("Payment status saved.");
    });

  const applyUsualPrice = (lineId: string): void =>
    attempt("price", async () => {
      onChange(await api.useInvoiceLinePrice(invoice.id, lineId));
      setSaved("The supplier's usual price has been updated. Past orders and costs are unchanged.");
    });

  const setLine = (key: string, patch: Partial<LineDraft>): void =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  const sum = invoice.linesTotal;
  const disagrees =
    sum !== null && invoice.netTotal !== null && Number(sum) !== Number(invoice.netTotal);

  return (
    <Stack spacing={3}>
      <BackLink
        to={`/purchasing/orders/${invoice.purchaseOrderId}`}
        label={invoice.orderReference}
      />
      <PageHeader
        title={invoice.invoiceNumber ?? "Invoice"}
        detail={`${invoice.supplierName}, for order ${invoice.orderReference}. Added ${formatDateTime(invoice.uploadedAt)} by ${invoice.uploadedByName}.`}
        actions={
          <Stack direction="row" spacing={1}>
            <Chip
              color={paymentColours[invoice.paymentStatus]}
              label={paymentLabels[invoice.paymentStatus]}
            />
            {invoice.overdue && <Chip color="error" label="Overdue" />}
            {invoice.checked && <Chip color="success" variant="outlined" label="Checked" />}
          </Stack>
        }
      />

      {problem !== null && (
        <Alert severity="error" role="alert" onClose={() => setProblem(null)}>
          {problem}
        </Alert>
      )}
      {saved !== null && (
        <Alert severity="success" onClose={() => setSaved(null)}>
          {saved}
        </Alert>
      )}

      <Box
        sx={{
          display: "grid",
          gap: 3,
          gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "minmax(0, 5fr) minmax(0, 7fr)" },
          alignItems: "start",
        }}
      >
        <Paper variant="outlined" sx={{ p: 2, position: { lg: "sticky" }, top: { lg: 16 } }}>
          <Typography variant="overline" color="text.secondary">
            The document
          </Typography>
          {!hasFile ? (
            <Stack spacing={1.5} sx={{ py: 2 }}>
              <Typography>
                There is no document on this invoice. Type the figures in from whatever you have, or
                add the photo or PDF now.
              </Typography>
              <input
                ref={picker}
                type="file"
                hidden
                accept={INVOICE_FILE_ACCEPT}
                aria-label="Choose the invoice file"
                onChange={attach}
              />
              <Box>
                <Button
                  variant="outlined"
                  disabled={busy !== null || invoice.paymentStatus === "Void"}
                  onClick={() => picker.current?.click()}
                >
                  {busy === "attach" ? "Adding…" : "Add the photo or PDF"}
                </Button>
              </Box>
            </Stack>
          ) : isPdf ? (
            <Stack spacing={1.5} sx={{ py: 2 }}>
              <Typography>
                This invoice is a PDF. Download it and keep it open beside this page while you check
                the figures.
              </Typography>
              <Box>
                <Button
                  variant="outlined"
                  startIcon={<FileDownloadRounded />}
                  component="a"
                  href={invoice.fileUrl}
                  download={invoice.fileName}
                >
                  Download {invoice.fileName}
                </Button>
              </Box>
            </Stack>
          ) : (
            <Box
              component="a"
              href={invoice.fileUrl}
              target="_blank"
              rel="noreferrer"
              sx={{ display: "block", maxHeight: { lg: "75vh" }, overflow: "auto", mt: 1 }}
            >
              <Box
                component="img"
                src={invoice.fileUrl}
                alt={`The invoice, ${invoice.fileName}`}
                sx={{ width: "100%", display: "block" }}
              />
            </Box>
          )}
        </Paper>

        <Stack spacing={3}>
          {hasFile && (
            <Paper variant="outlined" sx={{ p: 2.5 }}>
              <Stack spacing={1.5}>
                <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700 }}>
                  Fill this in from the document
                </Typography>
                {aiLoaded && !aiEnabled ? (
                  <Typography color="text.secondary">
                    AI has not been set up, so type the figures in yourself.
                  </Typography>
                ) : (
                  <Typography color="text.secondary">
                    Pressing the button sends this document to {aiHost ?? "the AI provider"} and
                    uses AI credit. Adding the file, looking at it and typing are free. Whatever is
                    read is only a suggestion until you check it.
                    {invoice.hasBeenRead ? " Reading again replaces what is filled in below." : ""}
                  </Typography>
                )}
                <Box>
                  <Button
                    variant="contained"
                    startIcon={<AutoAwesomeRounded />}
                    disabled={busy !== null || locked || !aiEnabled}
                    onClick={read}
                    sx={{ minWidth: SAME_WIDTH.form }}
                  >
                    {busy === "read"
                      ? "Reading, this can take half a minute…"
                      : invoice.hasBeenRead
                        ? "Read this invoice again"
                        : "Read this invoice"}
                  </Button>
                </Box>
                {invoice.checked && (
                  <Typography variant="caption" color="text.secondary">
                    Press Mark as not checked below before reading again.
                  </Typography>
                )}
                {reading !== null && reading.invoice.id === invoice.id && (
                  <Alert severity="info">
                    Read.
                    {reading.notes.map((entry) => (
                      <Box key={entry} component="span" sx={{ display: "block", mt: 0.5 }}>
                        {entry}
                      </Box>
                    ))}
                  </Alert>
                )}
              </Stack>
            </Paper>
          )}

          <Paper variant="outlined" sx={{ p: 2.5 }}>
            <Stack spacing={2}>
              <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700 }}>
                The figures
              </Typography>
              {locked && invoice.paymentStatus !== "Void" && (
                <Alert severity="info">
                  Checked by {invoice.checkedByName ?? "someone"}
                  {invoice.checkedAt === null ? "" : ` on ${formatDateTime(invoice.checkedAt)}`}.
                  Press Mark as not checked to change the figures.
                </Alert>
              )}
              {invoice.paymentStatus === "Void" && (
                <Alert severity="warning">
                  This invoice is cancelled. It is left out of every check and its number can be
                  used again.
                </Alert>
              )}
              <Box
                sx={{
                  display: "grid",
                  gap: 2,
                  gridTemplateColumns: { xs: "1fr", sm: "repeat(3, minmax(0, 1fr))" },
                }}
              >
                <TextField
                  label="Invoice number"
                  value={number}
                  disabled={locked}
                  onChange={(event) => setNumber(event.target.value)}
                />
                <TextField
                  label="Invoice date"
                  type="date"
                  value={date}
                  disabled={locked}
                  slotProps={{ inputLabel: { shrink: true } }}
                  onChange={(event) => setDate(event.target.value)}
                />
                <TextField
                  label="Due"
                  type="date"
                  value={due}
                  disabled={locked}
                  slotProps={{ inputLabel: { shrink: true } }}
                  onChange={(event) => setDue(event.target.value)}
                />
                <TextField
                  label="Before VAT (£)"
                  value={net}
                  disabled={locked}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  onChange={(event) => setNet(event.target.value)}
                />
                <TextField
                  label="VAT (£)"
                  value={vat}
                  disabled={locked}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  onChange={(event) => setVat(event.target.value)}
                />
                <TextField
                  label="Total (£)"
                  value={gross}
                  disabled={locked}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  onChange={(event) => setGross(event.target.value)}
                />
              </Box>

              <Typography variant="subtitle2" component="h3">
                Lines
              </Typography>
              <Stack spacing={1.5} role="list" aria-label="Invoice lines">
                {lines.map((line, index) => {
                  const stored = invoice.lines.find((candidate) => candidate.id === line.key);
                  /* Only a matched line whose price disagrees with the price list offers the button. */
                  const offer =
                    stored?.orderLineId !== null &&
                    stored?.unitPrice !== null &&
                    stored?.unitPrice !== undefined &&
                    stored.usualPrice !== stored.unitPrice
                      ? { id: stored.id, price: stored.unitPrice, pack: stored.packLabel }
                      : null;
                  return (
                    /* Stacked, not a table: beside the document this card is too narrow for six columns. */
                    <Box
                      key={line.key}
                      role="listitem"
                      sx={{
                        border: 1,
                        borderColor: "divider",
                        borderRadius: 2,
                        p: 1.5,
                        display: "grid",
                        gap: 1.5,
                      }}
                    >
                      <TextField
                        size="small"
                        fullWidth
                        label="Description"
                        value={line.description}
                        disabled={locked}
                        helperText={
                          line.supplierReference === ""
                            ? undefined
                            : `Supplier code ${line.supplierReference}`
                        }
                        slotProps={{
                          htmlInput: { "aria-label": `Line ${String(index + 1)} description` },
                        }}
                        onChange={(event) => setLine(line.key, { description: event.target.value })}
                      />
                      <TextField
                        select
                        size="small"
                        fullWidth
                        value={line.orderLineId}
                        disabled={locked}
                        slotProps={{
                          htmlInput: { "aria-label": `Line ${String(index + 1)} part` },
                        }}
                        onChange={(event) => setLine(line.key, { orderLineId: event.target.value })}
                      >
                        <MenuItem value="">Not on the order</MenuItem>
                        {invoice.match.lines.map((option) => (
                          <MenuItem key={option.orderLineId} value={option.orderLineId}>
                            {option.itemName}
                          </MenuItem>
                        ))}
                      </TextField>
                      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 1 }}>
                        <TextField
                          size="small"
                          label="Quantity"
                          value={line.quantity}
                          disabled={locked}
                          slotProps={{
                            htmlInput: {
                              inputMode: "decimal",
                              "aria-label": `Line ${String(index + 1)} quantity`,
                            },
                          }}
                          onChange={(event) => setLine(line.key, { quantity: event.target.value })}
                        />
                        <TextField
                          size="small"
                          label="Price each"
                          value={line.unitPrice}
                          disabled={locked}
                          slotProps={{
                            htmlInput: {
                              inputMode: "decimal",
                              "aria-label": `Line ${String(index + 1)} price each`,
                            },
                          }}
                          onChange={(event) => setLine(line.key, { unitPrice: event.target.value })}
                        />
                        <TextField
                          size="small"
                          label="Line total"
                          value={line.lineTotal}
                          disabled={locked}
                          slotProps={{
                            htmlInput: {
                              inputMode: "decimal",
                              "aria-label": `Line ${String(index + 1)} total`,
                            },
                          }}
                          onChange={(event) => setLine(line.key, { lineTotal: event.target.value })}
                        />
                      </Box>
                      {(offer !== null || !locked) && (
                        <Stack direction="row" spacing={1} sx={{ justifyContent: "space-between" }}>
                          {offer !== null ? (
                            <Button
                              size="small"
                              disabled={busy !== null}
                              onClick={() => applyUsualPrice(offer.id)}
                            >
                              Use {formatPounds(offer.price)} as their price
                              {offer.pack === null ? "" : ` for ${offer.pack}`}
                            </Button>
                          ) : (
                            <span />
                          )}
                          {!locked && (
                            <IconButton
                              size="small"
                              aria-label={`Remove line ${String(index + 1)}`}
                              onClick={() =>
                                setLines((current) =>
                                  current.filter((entry) => entry.key !== line.key),
                                )
                              }
                            >
                              <DeleteOutlineRounded fontSize="small" />
                            </IconButton>
                          )}
                        </Stack>
                      )}
                    </Box>
                  );
                })}
                {lines.length === 0 && (
                  <Typography color="text.secondary">
                    {hasFile
                      ? "No lines yet. Add them by hand, or press Read this invoice."
                      : "No lines yet. Fill them in from this delivery, or add them by hand."}
                  </Typography>
                )}
              </Stack>
              {!locked && (
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                  {lines.length === 0 && fromDelivery.length > 0 && (
                    <Button variant="outlined" size="small" onClick={() => setLines(fromDelivery)}>
                      Fill the lines from this delivery
                    </Button>
                  )}
                  <Button
                    size="small"
                    onClick={() =>
                      setLines((current) => [
                        ...current,
                        {
                          key: `new-${String(current.length)}-${String(Date.now())}`,
                          description: "",
                          supplierReference: "",
                          quantity: "",
                          unitPrice: "",
                          lineTotal: "",
                          orderLineId: "",
                        },
                      ])
                    }
                  >
                    Add a line
                  </Button>
                </Stack>
              )}
              {sum !== null && (
                <Typography color={disagrees ? "warning.main" : "text.secondary"}>
                  The lines come to {formatPounds(sum)} before VAT
                  {disagrees
                    ? `, but the invoice says ${formatPounds(invoice.netTotal)}. Check for a missing line, carriage or a discount.`
                    : "."}
                </Typography>
              )}

              <TextField
                label="Note (optional)"
                multiline
                minRows={2}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />

              {invoice.paymentStatus !== "Void" && (
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={evenOnPhoneSx}>
                  {invoice.checked ? (
                    <>
                      <Button disabled={busy !== null} onClick={() => save()}>
                        Save the note
                      </Button>
                      <Button
                        variant="outlined"
                        disabled={busy !== null}
                        onClick={() => save(false)}
                      >
                        Mark as not checked
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button variant="outlined" disabled={busy !== null} onClick={() => save()}>
                        {busy === "save" ? "Saving…" : "Save"}
                      </Button>
                      <Button
                        variant="contained"
                        disabled={busy !== null}
                        onClick={() => save(true)}
                      >
                        Save and mark as checked
                      </Button>
                    </>
                  )}
                </Stack>
              )}
            </Stack>
          </Paper>

          <Paper variant="outlined" sx={{ p: 2.5 }}>
            <Stack spacing={2}>
              <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700 }}>
                Payment
              </Typography>
              <Typography color="text.secondary">
                StockControl does not pay invoices. Record here what you have done, so the list of
                what is owed stays right.
              </Typography>
              <Box
                sx={{
                  display: "grid",
                  gap: 2,
                  gridTemplateColumns: { xs: "1fr", sm: "repeat(3, minmax(0, 1fr))" },
                }}
              >
                <TextField
                  select
                  label="Status"
                  value={status}
                  onChange={(event) => setStatus(event.target.value as InvoicePaymentStatus)}
                >
                  {invoicePaymentStatuses.map((option) => (
                    <MenuItem key={option} value={option}>
                      {paymentLabels[option]}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  label="Paid so far (£)"
                  value={paidAmount}
                  disabled={status === "Unpaid"}
                  slotProps={{ htmlInput: { inputMode: "decimal" } }}
                  onChange={(event) => setPaidAmount(event.target.value)}
                />
                <TextField
                  label="Paid on"
                  type="date"
                  value={paidOn}
                  disabled={status === "Unpaid"}
                  slotProps={{ inputLabel: { shrink: true } }}
                  onChange={(event) => setPaidOn(event.target.value)}
                />
              </Box>
              <Box>
                <Button
                  variant="outlined"
                  disabled={busy !== null}
                  onClick={pay}
                  sx={{ minWidth: SAME_WIDTH.form }}
                >
                  Save payment status
                </Button>
              </Box>
            </Stack>
          </Paper>
        </Stack>
      </Box>

      <OrderMatchReport match={invoice.match} onAddPack={(line) => setAddingPack(line)} />
      {addingPack !== null && (
        <PackDialog
          supplierId={invoice.supplierId}
          part={{ itemId: addingPack.itemId, itemName: addingPack.itemName, unit: addingPack.unit }}
          initial={{
            supplierReference: addingPack.billedAsCode,
            packPrice: addingPack.invoicedPrice,
          }}
          onClose={() => setAddingPack(null)}
          onSaved={() => {
            setAddingPack(null);
            /* The pack list changed, so what the invoice matches against has too. */
            void api.getInvoice(invoice.id).then(onChange);
          }}
        />
      )}
    </Stack>
  );
}

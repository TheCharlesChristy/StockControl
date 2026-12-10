import AddRounded from "@mui/icons-material/AddRounded";
import {
  Alert,
  Box,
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
import type { OrderMatchLineView, PurchaseOrderDetailView } from "@stockcontrol/contracts";
import { useCallback, useRef, useState, type ChangeEvent, type ReactElement } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { ApiError } from "../../api/ApiClient";
import { asApiError } from "../../api/as-api-error";
import { ErrorState, formatDate, LoadingRows } from "../../components/DataStates";
import { formatPounds } from "../../money";
import {
  INVOICE_FILE_ACCEPT,
  paymentColours,
  paymentLabels,
  readInvoiceFile,
} from "./invoice-format";
import { OrderMatchReport } from "./OrderMatchReport";
import { PackDialog } from "./PackDialog";

/**
 * The invoices for one order. Adding one only stores the file: nothing is sent
 * to the AI provider until somebody opens the invoice and presses Read.
 */
export function InvoicesSection({
  order,
}: {
  readonly order: PurchaseOrderDetailView;
}): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const load = useCallback(
    (signal: AbortSignal) => api.getOrderInvoices(order.id, signal),
    [api, order.id],
  );
  const invoices = useResource(load);
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [addingPack, setAddingPack] = useState<OrderMatchLineView | null>(null);
  const cancelled = order.status === "Cancelled";

  const choose = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    setBusy(true);
    setProblem(null);
    void readInvoiceFile(file)
      .then((body) => api.uploadInvoice(order.id, body))
      .then((invoice) => navigate(`/purchasing/invoices/${invoice.id}`))
      .catch((caught: unknown) => {
        /* A file that was turned away here says why in its own words; anything else came from the server. */
        setProblem(
          caught instanceof Error && !(caught instanceof ApiError)
            ? caught.message
            : asApiError(caught).message,
        );
        setBusy(false);
      });
  };

  return (
    <Stack spacing={2} className="no-print">
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: "center", justifyContent: "space-between" }}
      >
        <Typography variant="h6" component="h2">
          Invoices
        </Typography>
        {!cancelled && (
          <>
            <input
              ref={picker}
              type="file"
              hidden
              accept={INVOICE_FILE_ACCEPT}
              aria-label="Choose the invoice file"
              onChange={choose}
            />
            <Button
              variant="outlined"
              startIcon={<AddRounded />}
              disabled={busy}
              onClick={() => picker.current?.click()}
            >
              {busy ? "Adding…" : "Add an invoice"}
            </Button>
          </>
        )}
      </Stack>
      {problem !== null && (
        <Alert severity="error" role="alert" onClose={() => setProblem(null)}>
          {problem}
        </Alert>
      )}
      {invoices.status === "loading" && invoices.data === undefined && (
        <LoadingRows rows={2} label="Loading invoices" />
      )}
      {invoices.status === "error" && invoices.error !== undefined && (
        <ErrorState error={invoices.error} onRetry={invoices.reload} />
      )}
      {invoices.data !== undefined && (
        <>
          {invoices.data.invoices.length === 0 ? (
            <Typography color="text.secondary">
              No invoice has been added. Photograph or scan the supplier's invoice and add it here;
              you can type the figures in yourself or press Read this invoice to have them filled in
              for you.
            </Typography>
          ) : (
            <TableContainer component={Paper} variant="outlined">
              <Table size="small" aria-label={`Invoices on ${order.reference}`}>
                <TableHead>
                  <TableRow>
                    <TableCell>Invoice</TableCell>
                    <TableCell>Dated</TableCell>
                    <TableCell align="right">Total</TableCell>
                    <TableCell>Status</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {invoices.data.invoices.map((invoice) => (
                    <TableRow key={invoice.id} hover>
                      <TableCell>
                        <Typography
                          component={RouterLink}
                          to={`/purchasing/invoices/${invoice.id}`}
                          sx={{ fontWeight: 700, color: "text.primary", textDecoration: "none" }}
                        >
                          {invoice.invoiceNumber ?? "Number not entered"}
                        </Typography>
                        <Typography variant="caption" display="block" color="text.secondary">
                          {invoice.checked
                            ? "Figures confirmed"
                            : invoice.hasBeenRead
                              ? "Read, waiting to be checked"
                              : "Not read yet"}
                        </Typography>
                      </TableCell>
                      <TableCell>
                        {invoice.invoiceDate === null ? "–" : formatDate(invoice.invoiceDate)}
                      </TableCell>
                      <TableCell align="right">
                        {invoice.grossTotal === null ? "–" : formatPounds(invoice.grossTotal)}
                      </TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={0.5}>
                          <Chip
                            size="small"
                            color={paymentColours[invoice.paymentStatus]}
                            label={paymentLabels[invoice.paymentStatus]}
                          />
                          {invoice.overdue && <Chip size="small" color="error" label="Overdue" />}
                        </Stack>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          <Box>
            <OrderMatchReport match={invoices.data.match} onAddPack={setAddingPack} />
          </Box>
          {addingPack !== null && (
            <PackDialog
              supplierId={order.supplierId}
              part={{
                itemId: addingPack.itemId,
                itemName: addingPack.itemName,
                unit: addingPack.unit,
              }}
              initial={{
                supplierReference: addingPack.billedAsCode,
                packPrice: addingPack.invoicedPrice,
              }}
              onClose={() => setAddingPack(null)}
              onSaved={() => {
                setAddingPack(null);
                invoices.reload();
              }}
            />
          )}
        </>
      )}
    </Stack>
  );
}

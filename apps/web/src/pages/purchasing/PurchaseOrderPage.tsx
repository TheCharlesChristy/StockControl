import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import FileDownloadRounded from "@mui/icons-material/FileDownloadRounded";
import PrintRounded from "@mui/icons-material/PrintRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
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
import type { PurchaseOrderDetailView, SupplierDetailView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";
import { Link as RouterLink, useParams } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import {
  ErrorState,
  formatDate,
  formatQuantity,
  LoadingRows,
  PageHeader,
  StatTile,
  StatTileGrid,
} from "../../components/DataStates";
import { downloadCsv } from "../../csv";
import { formatPounds } from "../../money";
import { InvoicesSection } from "./InvoicesSection";
import { OrderLinesDialog } from "./OrderLinesDialog";
import { orderCsv, orderStatusColours, orderStatusLabels } from "./order-format";
import { ReceiveOrderDialog } from "./ReceiveOrderDialog";

type Action = "edit" | "receive" | "cancel";

export function PurchaseOrderPage(): ReactElement {
  const api = useApi();
  const { orderId = "" } = useParams<{ orderId: string }>();
  const load = useCallback(
    (signal: AbortSignal) => api.getPurchaseOrder(orderId, signal),
    [api, orderId],
  );
  const order = useResource(load);
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [booked, setBooked] = useState<PurchaseOrderDetailView | null>(null);
  const [supplier, setSupplier] = useState<SupplierDetailView | null>(null);

  const data = order.data;
  const finished = data?.status === "Received" || data?.status === "Cancelled";

  const run = (work: () => Promise<PurchaseOrderDetailView>): void => {
    setBusy(true);
    setProblem(null);
    void work()
      .then(() => {
        setAction(null);
        order.reload();
      })
      .catch((caught: unknown) => {
        setAction(null);
        setProblem(asApiError(caught).message);
      })
      .finally(() => setBusy(false));
  };

  const edit = (): void => {
    if (data === undefined) return;
    setBusy(true);
    setProblem(null);
    void api
      .getSupplier(data.supplierId)
      .then((loaded) => {
        setSupplier(loaded);
        setAction("edit");
      })
      .catch((caught: unknown) => setProblem(asApiError(caught).message))
      .finally(() => setBusy(false));
  };

  return (
    <Box className="print-report">
      {order.status === "loading" && data === undefined && (
        <LoadingRows rows={5} label="Loading the order" />
      )}
      {order.status === "error" && order.error !== undefined && (
        <ErrorState error={order.error} onRetry={order.reload} />
      )}
      {data !== undefined && (
        <Stack spacing={3}>
          <PageHeader
            eyebrow="Purchasing"
            title={data.reference}
            description={`${data.supplierName} · raised ${formatDate(data.createdAt)} by ${data.createdByName}`}
            leading={
              <IconButton
                component={RouterLink}
                to="/purchasing?tab=orders"
                aria-label="Back to orders"
                className="no-print"
              >
                <ArrowBackRounded />
              </IconButton>
            }
            actions={
              <Chip
                color={orderStatusColours[data.status]}
                label={orderStatusLabels[data.status]}
              />
            }
          />

          {problem !== null && (
            <Alert severity="error" role="alert" onClose={() => setProblem(null)}>
              {problem}
            </Alert>
          )}

          {booked !== null && (
            <Alert severity="success" className="no-print" onClose={() => setBooked(null)}>
              Booked in.{" "}
              {booked.status === "Received"
                ? "Everything on this order has arrived."
                : "Some of it is still to come."}{" "}
              Got the supplier's invoice? Add it under Invoices below.
            </Alert>
          )}

          <StatTileGrid>
            <StatTile
              label="Order total"
              value={data.totalCost === null ? "No prices" : formatPounds(data.totalCost)}
              caption={
                data.unpricedLines > 0
                  ? `${String(data.unpricedLines)} unpriced ${data.unpricedLines === 1 ? "line is" : "lines are"} left out`
                  : undefined
              }
              tone={data.unpricedLines > 0 ? "warning" : "neutral"}
            />
            <StatTile label="Lines" value={String(data.lineCount)} />
            <StatTile
              label="Expected"
              value={data.expectedOn === null ? "No date" : formatDate(data.expectedOn)}
            />
          </StatTileGrid>

          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" className="no-print">
            {data.status === "Draft" && (
              <Button variant="outlined" onClick={edit} disabled={busy}>
                Edit order
              </Button>
            )}
            {data.status === "Draft" && (
              <Button
                variant="contained"
                disabled={busy}
                onClick={() => run(() => api.markPurchaseOrderSent(data.id))}
              >
                I have sent this order
              </Button>
            )}
            {!finished && (
              <Button
                variant={data.status === "Draft" ? "outlined" : "contained"}
                disabled={busy}
                onClick={() => setAction("receive")}
              >
                Book in a delivery
              </Button>
            )}
            <Button
              startIcon={<FileDownloadRounded />}
              onClick={() => downloadCsv(`${data.reference}.csv`, orderCsv(data))}
            >
              Download CSV
            </Button>
            <Button startIcon={<PrintRounded />} onClick={() => window.print()}>
              Print
            </Button>
            {!finished && (
              <Button color="error" disabled={busy} onClick={() => setAction("cancel")}>
                Cancel order
              </Button>
            )}
          </Stack>

          <Alert severity="info" className="no-print">
            StockControl does not email suppliers. Download the order or print it, then send it from
            your own email
            {data.supplierEmail === null ? "" : ` (${data.supplierEmail})`}
            {data.supplierPhone === null ? "" : `, or ring ${data.supplierPhone}`}. Press I have
            sent this order once you have.
          </Alert>

          {data.note !== null && (
            <Paper variant="outlined" sx={{ p: 2.5 }}>
              <Typography variant="overline" color="text.secondary">
                Note for the supplier
              </Typography>
              <Typography sx={{ whiteSpace: "pre-wrap" }}>{data.note}</Typography>
            </Paper>
          )}

          <TableContainer component={Paper} variant="outlined">
            <Table aria-label={`Lines on ${data.reference}`}>
              <TableHead>
                <TableRow>
                  <TableCell>Part</TableCell>
                  <TableCell>Pack</TableCell>
                  <TableCell align="right">Ordered</TableCell>
                  <TableCell align="right">Received</TableCell>
                  <TableCell align="right">Still to come</TableCell>
                  <TableCell align="right">Price</TableCell>
                  <TableCell align="right">Cost</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.lines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell>
                      <Typography
                        component={RouterLink}
                        to={`/inventory/${line.itemId}`}
                        sx={{ fontWeight: 700, color: "text.primary", textDecoration: "none" }}
                      >
                        {line.itemName}
                      </Typography>
                      <Typography variant="caption" display="block" color="text.secondary">
                        {line.itemReference}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      {line.pack === null ? "–" : line.pack.label}
                      {line.pack !== null && line.pack.supplierReference !== null && (
                        <Typography variant="caption" display="block" color="text.secondary">
                          code {line.pack.supplierReference}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right">
                      {line.pack === null
                        ? `${formatQuantity(line.quantityOrdered)} ${line.unit}`
                        : formatQuantity(line.pack.packsOrdered)}
                      {line.pack !== null && (
                        <Typography variant="caption" display="block" color="text.secondary">
                          = {formatQuantity(line.quantityOrdered)} {line.unit}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right">
                      {line.pack === null
                        ? formatQuantity(line.quantityReceived)
                        : formatQuantity(line.pack.packsReceived)}
                    </TableCell>
                    <TableCell align="right">
                      {line.pack === null
                        ? formatQuantity(line.quantityOutstanding)
                        : formatQuantity(line.pack.packsOutstanding)}
                    </TableCell>
                    <TableCell align="right">
                      {line.unitPrice === null ? (
                        <Chip size="small" color="warning" label="No price" />
                      ) : line.pack !== null && line.pack.packPrice !== null ? (
                        <>
                          {formatPounds(line.pack.packPrice)}
                          <Typography variant="caption" display="block" color="text.secondary">
                            {formatPounds(line.unitPrice)} each
                          </Typography>
                        </>
                      ) : (
                        `${formatPounds(line.unitPrice)} each`
                      )}
                    </TableCell>
                    <TableCell align="right">
                      {line.lineCost === null ? "–" : formatPounds(line.lineCost)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>

          {data.status !== "Draft" && <InvoicesSection order={data} />}
        </Stack>
      )}

      {action === "edit" && data !== undefined && supplier !== null && (
        <OrderLinesDialog
          supplier={supplier}
          order={data}
          onClose={() => setAction(null)}
          onSaved={() => {
            setAction(null);
            order.reload();
          }}
        />
      )}
      {action === "receive" && data !== undefined && (
        <ReceiveOrderDialog
          order={data}
          onClose={() => setAction(null)}
          onReceived={(updated) => {
            setAction(null);
            setBooked(updated);
            order.reload();
          }}
        />
      )}
      {action === "cancel" && data !== undefined && (
        <Dialog open onClose={busy ? undefined : () => setAction(null)}>
          <DialogTitle>Cancel {data.reference}?</DialogTitle>
          <DialogContent>
            <DialogContentText>
              {data.status === "PartReceived"
                ? "Part of this order has already arrived and stays in stock. Cancelling stops waiting for the rest."
                : "Nothing has arrived on this order. It will stop counting as stock on its way, so the part can be suggested again."}
            </DialogContentText>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setAction(null)} disabled={busy}>
              Keep the order
            </Button>
            <Button
              color="error"
              variant="contained"
              disabled={busy}
              onClick={() => run(() => api.cancelPurchaseOrder(data.id))}
            >
              Cancel order
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  );
}

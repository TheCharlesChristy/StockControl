import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import MoreHorizRounded from "@mui/icons-material/MoreHorizRounded";
import PhotoCameraRounded from "@mui/icons-material/PhotoCameraRounded";
import PrintRounded from "@mui/icons-material/PrintRounded";
import StarBorderRounded from "@mui/icons-material/StarBorderRounded";
import StarRounded from "@mui/icons-material/StarRounded";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Menu,
  MenuItem,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import type { ItemDetailView, ItemPhotoView, LocationView } from "@stockcontrol/contracts";
import { useCallback, useState, type ChangeEvent, type ReactElement, type ReactNode } from "react";
import { Link as RouterLink, useParams, useSearchParams } from "react-router-dom";

import { useApi, useResource } from "../api/ApiContext";
import { useReloadWhenSent } from "../offline/OfflineContext";
import { useAuth } from "../auth/AuthContext";
import { useCapability } from "../auth/useCapability";
import { ApiError } from "../api/ApiClient";
import { CreateItemDialog } from "../components/CreateItemDialog";
import {
  ErrorState,
  formatAmount,
  formatTransactionTime,
  formatQuantity,
  LoadingRows,
  PageHeader,
  transactionKindLabels,
} from "../components/DataStates";
import { formatPounds } from "../money";
import { ItemQrCode } from "../components/ItemQrCode";
import { ItemAvatar } from "../components/ItemAvatar";
import { ImagePreview } from "../components/ImagePreview";
import { isValidEan13, ItemBarcode } from "../components/ItemBarcode";
import { readImageFile } from "../components/photo-files";
import { ReserveDialog } from "../components/ReserveDialog";
import { StockOperationDialog, type StockOperation } from "../components/StockOperationDialog";
import { StockRequestDialog } from "../components/StockRequestDialog";
import { usePhone } from "../components/usePhone";
import { ListRow, RowFigure, RowList, SectionHeading } from "../components/Rows";
import { ShelfLabel } from "../components/ShelfLabel";
import { StockLevelChip } from "../components/StockLevelChip";
import { BackLink, PageMenuSlot, StickyAction } from "../layout/PageChrome";
import { colours } from "../theme";
import { ItemLocationDialog } from "./ItemLocationDialog";

/**
 * A section most visits do not need. It stays in the page, closed, so the
 * thing a person came to do is not pushed down the screen by it.
 */
function Folded({
  title,
  className,
  helpTarget,
  unmount = false,
  children,
}: {
  readonly title: string;
  readonly className?: string;
  readonly helpTarget?: string;
  readonly unmount?: boolean;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Accordion
      disableGutters
      square
      elevation={0}
      className={className}
      data-help-target={helpTarget}
      /* Nothing in a closed section is fetched, which for photos is most of the page. */
      slotProps={{ transition: { unmountOnExit: unmount } }}
      sx={{ "&::before": { display: "none" }, borderBottom: `1px solid ${colours.line}` }}
    >
      <AccordionSummary expandIcon={<ExpandMoreRounded />} sx={{ minHeight: 56, px: 0 }}>
        <Typography component="h2" sx={{ fontSize: "1.0625rem", fontWeight: 700 }}>
          {title}
        </Typography>
      </AccordionSummary>
      <AccordionDetails sx={{ px: 0, pb: 2.5 }}>{children}</AccordionDetails>
    </Accordion>
  );
}

function ItemPhotoGallery({
  item,
  canManage,
  onChanged,
}: {
  readonly item: ItemDetailView;
  readonly canManage: boolean;
  readonly onChanged: () => void;
}): ReactElement {
  const api = useApi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const upload = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    if (files.length === 0) return;
    setBusy(true);
    setError(undefined);
    void (async (): Promise<void> => {
      const failures: string[] = [];
      for (const file of files) {
        try {
          const input = await readImageFile(file);
          await api.uploadItemPhoto(item.id, input);
        } catch (caught: unknown) {
          failures.push(
            caught instanceof ApiError
              ? caught.message
              : caught instanceof Error
                ? caught.message
                : `${file.name} could not be uploaded.`,
          );
        }
      }
      if (failures.length > 0) setError(failures.join(" "));
      onChanged();
    })().finally(() => setBusy(false));
  };

  const remove = (photo: ItemPhotoView): void => {
    setBusy(true);
    setError(undefined);
    void api
      .deleteItemPhoto(item.id, photo.id)
      .then(onChanged)
      .catch((caught: unknown) =>
        setError(caught instanceof ApiError ? caught.message : "Photo could not be removed."),
      )
      .finally(() => setBusy(false));
  };

  const setCover = (photo: ItemPhotoView): void => {
    setBusy(true);
    setError(undefined);
    void api
      .setItemPhotoCover(item.id, photo.id)
      .then(onChanged)
      .catch((caught: unknown) =>
        setError(caught instanceof ApiError ? caught.message : "Cover photo could not be changed."),
      )
      .finally(() => setBusy(false));
  };

  return (
    <Folded
      title={item.photos.length === 0 ? "Photos" : `Photos (${String(item.photos.length)})`}
      className="no-print"
      unmount
    >
      <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" spacing={1.5}>
        <Typography color="text.secondary">
          {item.photos.length === 0 ? "No photos yet." : "Up to 10 photos."}
        </Typography>
        {canManage && item.photos.length < 10 && (
          <Button
            component="label"
            variant="outlined"
            startIcon={<PhotoCameraRounded />}
            disabled={busy}
          >
            Add photos
            <input hidden type="file" multiple accept="image/png,image/jpeg" onChange={upload} />
          </Button>
        )}
      </Stack>
      {error !== undefined && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {error}
        </Alert>
      )}
      {item.photos.length > 0 && (
        <Stack direction="row" flexWrap="wrap" useFlexGap gap={2} sx={{ mt: 1 }}>
          {item.photos.map((photo) => (
            <Paper
              key={photo.id}
              variant="outlined"
              sx={{ width: { xs: "100%", sm: 190 }, overflow: "hidden" }}
            >
              <ImagePreview
                src={photo.url}
                alt={`${item.name} — ${photo.originalFileName}`}
                sx={{ display: "flex", width: "100%" }}
              >
                <Box
                  component="img"
                  src={photo.url}
                  alt={`${item.name} — ${photo.originalFileName}`}
                  sx={{
                    display: "block",
                    width: "100%",
                    height: 145,
                    objectFit: "cover",
                    bgcolor: "action.hover",
                  }}
                />
              </ImagePreview>
              <Stack spacing={0.75} sx={{ p: 1.25 }}>
                <Typography variant="caption" noWrap title={photo.originalFileName}>
                  {photo.originalFileName}
                </Typography>
                {photo.isCover ? (
                  <Typography
                    variant="caption"
                    color="primary.main"
                    sx={{ fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 0.5 }}
                  >
                    <StarRounded fontSize="inherit" /> Primary photo
                  </Typography>
                ) : canManage ? (
                  <Button
                    size="small"
                    startIcon={<StarBorderRounded />}
                    onClick={() => setCover(photo)}
                    disabled={busy}
                  >
                    Set as primary
                  </Button>
                ) : null}
                {canManage && (
                  <Button
                    size="small"
                    color="error"
                    startIcon={<DeleteOutlineRounded />}
                    onClick={() => remove(photo)}
                    disabled={busy}
                  >
                    Remove
                  </Button>
                )}
              </Stack>
            </Paper>
          ))}
        </Stack>
      )}
    </Folded>
  );
}

/** Which shelf it left and which it went to, drawn as shelves. */
function Movement({
  from,
  to,
}: {
  readonly from: string | null;
  readonly to: string | null;
}): ReactElement | null {
  if (from === null && to === null) return null;

  return (
    <Box
      component="span"
      sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.75, my: 0.25 }}
    >
      {from !== null && (
        <>
          from <ShelfLabel code={from} />
        </>
      )}
      {to !== null && (
        <>
          to <ShelfLabel code={to} />
        </>
      )}
    </Box>
  );
}

/*
 * Keyed by the address so that going from one record to another starts a fresh
 * page. The loader keeps what it last fetched on screen while it fetches, which
 * is right for a refresh and wrong here: after scanning item B the page kept
 * showing item A, with working buttons that posted stock against A.
 */
export function ItemDetailPage(): ReactElement {
  const { itemId = "" } = useParams<{ itemId: string }>();

  return <ItemDetailPageContent key={itemId} />;
}

function ItemDetailPageContent(): ReactElement {
  const api = useApi();
  const { user } = useAuth();
  const { itemId = "" } = useParams<{ itemId: string }>();
  const canManageStock = useCapability("manageStock");
  const phone = usePhone();
  const canManageCatalogue = useCapability("manageCatalogue");
  const canReserve = useCapability("reserve");
  const [params, setParams] = useSearchParams();
  const [reserving, setReserving] = useState(false);
  const [reservedUrl, setReservedUrl] = useState<string | null>(null);
  const [operationLocation, setOperationLocation] = useState("");
  const receiveFromLink = params.get("receive") === "1";
  const takeFromLink = params.get("take") === "1";
  const canIssue = useCapability("issue");
  const canRequestStock = useCapability("requestStock");
  const seesEveryonesActivity = useCapability("viewAllActivity");
  const [operation, setOperation] = useState<StockOperation | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  const [moreActionsAnchor, setMoreActionsAnchor] = useState<HTMLElement | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [locationMapOpen, setLocationMapOpen] = useState(false);

  const loadItem = useCallback((signal: AbortSignal) => api.getItem(itemId, signal), [api, itemId]);
  const loadLocations = useCallback((signal: AbortSignal) => api.listLocations(signal), [api]);
  const item = useResource(loadItem);
  useReloadWhenSent(item.reload);
  const locations = useResource(loadLocations);

  const data = item.data;
  const locationList: readonly LocationView[] = locations.data?.locations ?? [];
  /* An Engineer looks parts up in Find stock; the parts list is the office's. */
  const backTo = user?.role === "Engineer" ? "/stock" : "/inventory";

  const activeOperation =
    operation ??
    (data?.isActive !== true
      ? null
      : canManageStock && receiveFromLink
        ? "receive"
        : canIssue && takeFromLink
          ? "issue"
          : null);

  const closeOperation = (): void => {
    setOperation(null);
    setOperationLocation("");
    if (receiveFromLink || takeFromLink) {
      const next = new URLSearchParams(params);
      next.delete("receive");
      next.delete("take");
      setParams(next, { replace: true });
    }
  };

  const handleCompleted = (updated: ItemDetailView): void => {
    void updated;
    item.reload();
  };

  const toggleArchived = (): void => {
    if (data === undefined) {
      return;
    }

    setArchiving(true);
    setActionError(null);
    void api
      .updateItem(data.id, { isActive: !data.isActive })
      .then(() => {
        setConfirmingArchive(false);
        return item.reload();
      })
      .catch((caught: unknown) => {
        setActionError(
          caught instanceof ApiError ? caught.message : "The item could not be updated.",
        );
      })
      .finally(() => setArchiving(false));
  };

  const closeMoreActions = (): void => {
    setMoreActionsAnchor(null);
  };

  const canAct = data?.isActive === true;
  /* In the order people reach for them; the first is the page's one blue button. */
  const actions = [
    ...(canManageStock && canAct
      ? [
          {
            label: "Add stock",
            help: "item-receive",
            track: "items.add-stock" as const,
            run: () => setOperation("receive"),
          },
        ]
      : []),
    ...(canIssue && canAct
      ? [{ label: "Take from store", help: "item-take", run: () => setOperation("issue") }]
      : []),
    ...(canRequestStock && canAct
      ? [{ label: "Request stock", help: "item-request", run: () => setRequesting(true) }]
      : []),
  ];
  /* A phone has room for two side by side; the rest wait in its "..." menu. */
  const shown = phone ? actions.slice(0, 2) : actions;
  const buttons = shown.map((action, index) => (
    <Button
      key={action.label}
      variant={index === 0 ? "contained" : "outlined"}
      data-help-target={action.help}
      {...("track" in action ? { "data-track": action.track } : {})}
      onClick={action.run}
    >
      {action.label}
    </Button>
  ));
  const moreButton = phone ? (
    <IconButton
      aria-label="More"
      data-help-target="item-more"
      onClick={(event) => setMoreActionsAnchor(event.currentTarget)}
      aria-haspopup="menu"
      aria-expanded={moreActionsAnchor !== null}
    >
      <MoreHorizRounded />
    </IconButton>
  ) : (
    <Button
      variant="outlined"
      data-help-target="item-more"
      onClick={(event) => setMoreActionsAnchor(event.currentTarget)}
      aria-haspopup="menu"
      aria-expanded={moreActionsAnchor !== null}
    >
      More
    </Button>
  );

  return (
    <Box>
      <BackLink to={backTo} label="Stock" />

      {item.status === "error" && item.error !== undefined && (
        <ErrorState error={item.error} onRetry={item.reload} />
      )}

      {item.status === "loading" && data === undefined && <LoadingRows rows={8} />}

      {data !== undefined && (
        <>
          <PageHeader
            title={data.name}
            leading={<ItemAvatar name={data.name} photoUrl={data.coverPhotoUrl} size={64} />}
            detail={[
              data.reference,
              ...(data.partNumber === null ? [] : [`part number ${data.partNumber}`]),
              ...(data.barcode === null ? [] : [`barcode ${data.barcode}`]),
            ].join(", ")}
            actions={
              phone ? undefined : (
                <>
                  {buttons}
                  {moreButton}
                </>
              )
            }
          />
          {phone && <PageMenuSlot>{moreButton}</PageMenuSlot>}
          <Menu
            anchorEl={moreActionsAnchor}
            open={moreActionsAnchor !== null}
            onClose={closeMoreActions}
          >
            {actions.slice(shown.length).map((action) => (
              <MenuItem
                key={action.label}
                data-help-target={action.help}
                onClick={() => {
                  closeMoreActions();
                  action.run();
                }}
              >
                {action.label}
              </MenuItem>
            ))}
            <MenuItem
              key="map"
              data-help-target="item-location"
              onClick={() => {
                closeMoreActions();
                setLocationMapOpen(true);
              }}
            >
              Show on map
            </MenuItem>
            {canReserve && data.isActive && (
              <MenuItem
                key="reserve"
                onClick={() => {
                  closeMoreActions();
                  setReserving(true);
                }}
              >
                Set aside for a job
              </MenuItem>
            )}
            {canManageStock && [
              <MenuItem
                key="transfer"
                data-track="item.move"
                onClick={() => {
                  closeMoreActions();
                  setOperation("transfer");
                }}
              >
                Move to another store
              </MenuItem>,
              <MenuItem
                key="adjust"
                data-track="item.fix-count"
                onClick={() => {
                  closeMoreActions();
                  setOperation("adjust");
                }}
              >
                Fix the count
              </MenuItem>,
            ]}
            {canManageCatalogue && [
              <MenuItem
                key="edit"
                onClick={() => {
                  closeMoreActions();
                  setEditing(true);
                }}
              >
                Edit its details
              </MenuItem>,
              <MenuItem
                key="archive"
                onClick={() => {
                  closeMoreActions();
                  if (data.isActive) {
                    setConfirmingArchive(true);
                  } else {
                    toggleArchived();
                  }
                }}
                disabled={archiving}
              >
                {data.isActive ? "Archive this part" : "Restore this part"}
              </MenuItem>,
            ]}
          </Menu>

          {reservedUrl !== null && (
            <Alert severity="success" sx={{ mt: 2 }} onClose={() => setReservedUrl(null)}>
              Stock set aside.{" "}
              <Button component={RouterLink} to={reservedUrl}>
                See the job
              </Button>
            </Alert>
          )}
          {!data.isActive && (
            <Alert severity="info" sx={{ mb: 2.5 }} className="no-print">
              This part is archived. Its history is kept, but it cannot be added, taken out or set
              aside until it is restored.
            </Alert>
          )}

          {actionError !== null && (
            <Alert severity="error" role="alert" sx={{ mb: 2.5 }} className="no-print">
              {actionError}
            </Alert>
          )}

          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "minmax(0, 1fr) 340px" },
              columnGap: 6,
              rowGap: 3,
              alignItems: "start",
            }}
          >
            <Stack spacing={3} className="no-print">
              {/*
               * One figure leads, because "Free to take" is the number a person
               * came for; the rest are context for it and read as a line.
               */}
              <Box data-help-target="item-figures">
                <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 1.25 }}>
                  <Typography
                    component="span"
                    sx={{
                      color: "primary.main",
                      fontSize: "4.25rem",
                      lineHeight: 1,
                      fontWeight: 800,
                      letterSpacing: "-0.03em",
                    }}
                  >
                    {formatAmount(data.available, data.unit)}
                  </Typography>
                  <Typography component="span" sx={{ fontSize: "1.25rem", fontWeight: 700 }}>
                    free to take
                  </Typography>
                  {data.belowThreshold && (
                    <Box component="span" sx={{ alignSelf: "center" }}>
                      <StockLevelChip item={data} />
                    </Box>
                  )}
                </Box>
                <Typography color="text.secondary" sx={{ mt: 1 }}>
                  {[
                    Number(data.reserved) > 0
                      ? `${formatAmount(data.reserved, data.unit)} more set aside for jobs`
                      : "None set aside for a job",
                    ...(Number(data.atJobSites) > 0
                      ? [`${formatAmount(data.atJobSites, data.unit)} out on job sites`]
                      : []),
                    ...(Number(data.inVans) > 0
                      ? [`${formatAmount(data.inVans, data.unit)} in vans`]
                      : []),
                    ...(data.lowStockThreshold === null
                      ? []
                      : [`minimum ${formatAmount(data.lowStockThreshold, data.unit)}`]),
                  ].join(", ")}
                </Typography>
              </Box>

              <Box data-help-target="item-stock-balances">
                <SectionHeading title="Where it is" />
                {data.balances.length === 0 ? (
                  <Typography color="text.secondary" sx={{ py: 1.5 }}>
                    There is none anywhere yet.
                  </Typography>
                ) : (
                  <RowList label="Stock by location">
                    {data.balances.map((balance) => (
                      <ListRow
                        key={balance.locationId}
                        title={<ShelfLabel code={balance.locationCode} size="large" />}
                        end={
                          <Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
                            {canManageStock &&
                              data.isActive &&
                              balance.kind !== "JobSite" &&
                              Number(balance.quantity) > 0 && (
                                <Button
                                  size="small"
                                  aria-label={`Fix the count at ${balance.locationCode}`}
                                  onClick={() => {
                                    setOperationLocation(balance.locationId);
                                    setOperation("adjust");
                                  }}
                                >
                                  Fix the count
                                </Button>
                              )}
                            <RowFigure value={formatAmount(balance.quantity, data.unit)} />
                          </Box>
                        }
                      >
                        <Typography component="span" variant="body2" color="text.secondary">
                          {balance.kind === "JobSite"
                            ? `On site: ${balance.locationName}`
                            : balance.locationName}
                        </Typography>
                      </ListRow>
                    ))}
                  </RowList>
                )}
              </Box>

              <Box data-help-target="item-transactions">
                <SectionHeading
                  title={seesEveryonesActivity ? "Last movements" : "What you moved"}
                  action={
                    <Button
                      component={RouterLink}
                      to={`/activity?itemId=${encodeURIComponent(data.reference)}`}
                    >
                      See the full log
                    </Button>
                  }
                />
                {data.recentTransactions.length === 0 ? (
                  <Typography color="text.secondary" sx={{ py: 1.5 }}>
                    {seesEveryonesActivity
                      ? "None of this has moved yet."
                      : "You have not moved any of this yet."}
                  </Typography>
                ) : (
                  <RowList label="Last movements">
                    {data.recentTransactions.slice(0, 5).map((transaction) => (
                      <ListRow
                        key={transaction.id}
                        title={transactionKindLabels[transaction.kind]}
                        end={<RowFigure value={formatAmount(transaction.quantity, data.unit)} />}
                      >
                        <Movement
                          from={transaction.fromLocationCode}
                          to={transaction.toLocationCode}
                        />
                        <Typography component="span" variant="body2" color="text.secondary">
                          {[
                            formatTransactionTime(transaction),
                            ...(seesEveryonesActivity ? [transaction.actorName] : []),
                            ...(transaction.reason === null ? [] : [transaction.reason]),
                          ].join(", ")}
                        </Typography>
                      </ListRow>
                    ))}
                  </RowList>
                )}
              </Box>
            </Stack>

            <Box>
              <ItemPhotoGallery
                item={data}
                canManage={canManageCatalogue}
                onChanged={item.reload}
              />
              <>
                {data.cost !== null && (
                  <Folded title="Cost" className="no-print" helpTarget="item-cost">
                    <Stack spacing={1.25}>
                      <Stack direction="row" justifyContent="space-between" spacing={2}>
                        <Typography color="text.secondary">Usual cost</Typography>
                        <Typography sx={{ fontWeight: 700 }}>
                          {data.cost.unitCost === null
                            ? "Not set"
                            : formatPounds(data.cost.unitCost)}
                        </Typography>
                      </Stack>
                      <Stack direction="row" justifyContent="space-between" spacing={2}>
                        <Typography color="text.secondary">Last paid</Typography>
                        <Typography sx={{ fontWeight: 700, textAlign: "right" }}>
                          {data.cost.lastPaidCost === null
                            ? "Not yet"
                            : `${formatPounds(data.cost.lastPaidCost)}${
                                data.cost.lastPaidReference === null
                                  ? ""
                                  : ` (${data.cost.lastPaidReference})`
                              }`}
                        </Typography>
                      </Stack>
                      <Stack direction="row" justifyContent="space-between" spacing={2}>
                        <Typography color="text.secondary">Stock worth</Typography>
                        <Typography sx={{ fontWeight: 700, textAlign: "right" }}>
                          {data.cost.stockWorth === null
                            ? "No cost yet"
                            : `${formatPounds(data.cost.stockWorth)} for ${formatQuantity(data.onHand)}`}
                        </Typography>
                      </Stack>
                    </Stack>
                    {data.cost.effectiveCost === null && (
                      <Alert severity="warning" sx={{ mt: 2 }}>
                        This part has no cost yet, so jobs that use it show it as "No cost yet"
                        instead of counting it as free.
                      </Alert>
                    )}
                    {canManageCatalogue && (
                      <Button
                        size="small"
                        onClick={() => setEditing(true)}
                        sx={{ mt: 1.5, ml: -1 }}
                      >
                        Edit usual cost
                      </Button>
                    )}
                  </Folded>
                )}
                <Folded
                  title="Label, QR code and barcode"
                  className="print-label"
                  helpTarget="item-scan"
                >
                  <Box className="no-print">
                    <ItemQrCode reference={data.reference} url={window.location.href} />
                    {isValidEan13(data.barcode) && (
                      <Box sx={{ mt: 2, pt: 2, borderTop: "1px solid", borderColor: "divider" }}>
                        <Typography variant="caption" display="block" textAlign="center">
                          Barcode
                        </Typography>
                        <ItemBarcode value={data.barcode} />
                      </Box>
                    )}
                    <Typography
                      variant="body2"
                      color="text.secondary"
                      sx={{ mt: 2, textAlign: "center" }}
                    >
                      Point a phone camera at the QR code or barcode to identify this item.
                    </Typography>
                    <Button
                      fullWidth
                      variant="outlined"
                      startIcon={<PrintRounded />}
                      onClick={() => window.print()}
                      sx={{ mt: 2 }}
                    >
                      Print label
                    </Button>
                  </Box>
                  <Box
                    className="print-only"
                    sx={{ display: "none" }}
                    aria-label="Printable item label"
                  >
                    <Typography component="p" className="print-name">
                      {data.name}
                    </Typography>
                    <Typography component="p" className="print-reference">
                      {data.reference}
                    </Typography>
                    <Box className="print-qr">
                      <ItemQrCode
                        reference={data.reference}
                        url={window.location.href}
                        size={166}
                        showReference={false}
                      />
                    </Box>
                    {isValidEan13(data.barcode) && (
                      <Box className="print-barcode">
                        <ItemBarcode value={data.barcode} />
                      </Box>
                    )}
                  </Box>
                </Folded>
              </>
            </Box>
          </Box>
          {phone && buttons.length > 0 && <StickyAction>{buttons}</StickyAction>}

          {reserving && (
            <ReserveDialog
              item={data}
              onClose={() => setReserving(false)}
              onDone={(jobId, id) => {
                setReservedUrl(id === null ? `/jobs/${jobId}` : `/jobs/${jobId}?reservation=${id}`);
                item.reload();
              }}
            />
          )}
          {activeOperation !== null && (
            <StockOperationDialog
              operation={activeOperation}
              initialLocationId={operationLocation}
              item={data}
              locations={locationList}
              onClose={closeOperation}
              onCompleted={handleCompleted}
            />
          )}

          <ItemLocationDialog
            open={locationMapOpen}
            item={data}
            api={api}
            onClose={() => setLocationMapOpen(false)}
          />

          {requesting && (
            <StockRequestDialog
              item={data}
              onClose={() => setRequesting(false)}
              onCreated={() => {
                setRequesting(false);
                item.reload();
              }}
            />
          )}

          {editing && (
            <CreateItemDialog
              item={data}
              onClose={() => setEditing(false)}
              onCreated={() => {
                setEditing(false);
                item.reload();
              }}
            />
          )}

          {/*
           * Archiving is undone by the Restore button next to it, so this is a
           * short question rather than a warning — but it sits one pixel from
           * Edit, and it stops the item being used, so it should not fire on a
           * misclick.
           */}
          <Dialog
            open={confirmingArchive}
            onClose={() => setConfirmingArchive(false)}
            fullWidth
            maxWidth="xs"
          >
            <DialogTitle>Archive {data.reference}?</DialogTitle>
            <DialogContent>
              <DialogContentText>
                It cannot be added, taken out or set aside while archived, and searches leave it
                out. Its history is kept, and Restore brings it back.
              </DialogContentText>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmingArchive(false)} disabled={archiving}>
                Cancel
              </Button>
              <Button variant="contained" onClick={toggleArchived} disabled={archiving}>
                {archiving ? "Archiving…" : "Archive"}
              </Button>
            </DialogActions>
          </Dialog>
        </>
      )}
    </Box>
  );
}

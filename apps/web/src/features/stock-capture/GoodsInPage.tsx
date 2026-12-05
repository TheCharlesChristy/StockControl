import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import AutoAwesomeRounded from "@mui/icons-material/AutoAwesomeRounded";
import PhotoLibraryRounded from "@mui/icons-material/PhotoLibraryRounded";
import QrCodeScannerRounded from "@mui/icons-material/QrCodeScannerRounded";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Switch,
  Typography,
} from "@mui/material";
import {
  CAPTURE_MAX_PHOTOS,
  type ItemDetailView,
  type LocationView,
  type StockCaptureBatchView,
} from "@stockcontrol/contracts";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { ChangeEvent, ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { ApiError } from "../../api/ApiClient";
import { useApi, useResource } from "../../api/ApiContext";
import { useAuth } from "../../auth/AuthContext";
import { ErrorState, LoadingRows, PageHeader } from "../../components/DataStates";
import { createBarcodeProvider, type BarcodeProvider } from "../scan/barcode/provider";
import {
  isAcceptedSource,
  nextOrdinals,
  revokePreviews,
  type CapturedPhoto,
} from "../scan/photo-tray";
import { ScanSheet } from "../scan/ScanSheet";
import {
  clearQuantity,
  loadQuantity,
  loadReceivingStore,
  loadUseAi,
  pruneQuantities,
  saveQuantity,
  saveReceivingStore,
  saveUseAi,
} from "./capture-storage";
import {
  goodsReducer,
  initialGoodsState,
  newLine,
  recoveredLine,
  summarise,
  type GoodsLine,
} from "./goods-in";
import {
  commitCommand,
  defaultImagePipeline,
  messageFor,
  runLimited,
  sendLine,
  SendFailure,
  startManualSession,
  type CaptureImagePipeline,
} from "./goods-in-pipeline";
import { GoodsInLine } from "./GoodsInLine";
import { takeCaptureHandoff, type CaptureHandoff } from "./handoff";
import { createIdempotencyKeeper, type IdempotencyKeeper } from "./idempotency";
import { QUEUE_CHANGED_EVENT } from "./queue-events";
import { selectionForItem, selectionName } from "./selection";

const POLL_INITIAL_MS = 2_000;
const POLL_MAX_MS = 8_000;
const POLL_BACKOFF_STEP_MS = 1_000;
/** Two at a time: a delivery of thirty photographs should not open thirty
 *  uploads at once on a phone, nor take thirty round trips one after another. */
const SEND_CONCURRENCY = 2;
/** One after another. Each is a few milliseconds, and in order means a line
 *  that is refused never races the line after it for the same batch. */
const ADD_CONCURRENCY = 1;

const newId = (): string => crypto.randomUUID();

export interface GoodsInPageProps {
  /** Overrides the real decoder in tests, which have no canvas. */
  readonly barcodeProvider?: BarcodeProvider;
  readonly imagePipeline?: CaptureImagePipeline;
}

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

/**
 * Goods in: everything that arrived, in one list.
 *
 * Point the camera at a label or take a photograph and a line appears. A
 * barcode the catalogue knows needs nothing from anybody. Anything else waits,
 * on this device, for one press that reads them all together and says what it
 * will send and where. Then the only things left to do are the ones the
 * machine was not sure about, and a single button that adds the lot.
 *
 * The server's recognition sessions are unchanged underneath, one per
 * photographed item. This page is what makes them feel like a list.
 */
export function GoodsInPage({
  barcodeProvider,
  imagePipeline = defaultImagePipeline,
}: GoodsInPageProps = {}): ReactElement {
  const api = useApi();
  const owner = useAuth().user?.id ?? "";
  const [state, dispatch] = useReducer(goodsReducer, initialGoodsState);
  const { lines } = state;
  const linesRef = useRef(lines);
  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);

  const [load, setLoad] = useState<
    | { readonly kind: "Loading" }
    | { readonly kind: "Failed"; readonly message: string }
    | { readonly kind: "Ready"; readonly batch: StockCaptureBatchView }
  >({ kind: "Loading" });
  const batch = load.kind === "Ready" ? load.batch : null;
  const batchId = batch?.id ?? null;

  /* Read when the person is known, not at first render: the signed-in user can
   * arrive a moment after the page does, and a store remembered under their id
   * would be looked for under nobody's. */
  const [chosenStore, setChosenStore] = useState<string | null>(null);
  const storeId = useMemo(() => chosenStore ?? loadReceivingStore(owner), [chosenStore, owner]);
  const [openingCount, setOpeningCount] = useState(false);
  const [chosenUseAi, setChosenUseAi] = useState<boolean | undefined>(undefined);
  const useAi = useMemo(() => chosenUseAi ?? loadUseAi(owner), [chosenUseAi, owner]);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [connectionLost, setConnectionLost] = useState(false);
  const [readingFiles, setReadingFiles] = useState(false);
  const [returnChat, setReturnChat] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [adding, setAdding] = useState(false);

  const provider = useRef(barcodeProvider ?? createBarcodeProvider()).current;
  const startedRef = useRef(false);
  const entryKeepers = useRef(new Map<string, IdempotencyKeeper>()).current;
  const manualKeepers = useRef(new Map<string, IdempotencyKeeper>()).current;
  const pollDelayRef = useRef(POLL_INITIAL_MS);

  const loadLocations = useCallback((signal: AbortSignal) => api.listLocations(signal), [api]);
  const locations = useResource(loadLocations);
  const stores: readonly LocationView[] = useMemo(
    () =>
      (locations.data?.locations ?? []).filter(
        ({ kind, isActive }) => kind === "Store" && isActive,
      ),
    [locations.data],
  );
  /* A remembered store that has since been archived is not a choice, and a
   * single store is not a question. */
  const store =
    stores.find(({ id }) => id === storeId) ?? (stores.length === 1 ? stores[0] : undefined);
  const storeName = store === undefined ? "" : store.path || store.name;

  const loadAiStatus = useCallback((signal: AbortSignal) => api.aiStatus(signal), [api]);
  const aiStatus = useResource(loadAiStatus);
  const ai = aiStatus.data;
  const aiOff = ai !== undefined && !ai.enabled;
  const aiLimit = ai?.limitReached === true;

  const summary = useMemo(() => summarise(lines), [lines]);

  // ---- Loading, and picking up where a reload left off -----------------------

  const addLines = useCallback((added: readonly GoodsLine[]): void => {
    if (added.length > 0) dispatch({ type: "LinesAdded", lines: added });
  }, []);

  /** Turns what another screen handed over into lines. Photographs stay on this
   *  device: handing them over is not sending them. */
  const linesFromHandoff = useCallback((offer: CaptureHandoff): readonly GoodsLine[] => {
    if (offer.conversationId !== undefined) setReturnChat(offer.conversationId);

    if (offer.item !== undefined) {
      // The Assistant already matched it to the catalogue, so the photographs
      // have nothing left to say.
      revokePreviews(offer.photos);
      return [newLine({ id: newId(), sessionKey: newId(), choice: selectionForItem(offer.item) })];
    }

    if (offer.photos.length === 0) return [];
    return [
      newLine({
        id: newId(),
        sessionKey: newId(),
        photos: offer.photos,
        hint: {
          ...(offer.name === undefined ? {} : { name: offer.name }),
          ...(offer.partNumber === undefined ? {} : { partNumber: offer.partNumber }),
        },
      }),
    ];
  }, []);

  useEffect(() => {
    if (owner === "" || startedRef.current) return;
    startedRef.current = true;
    // Taken before anything awaits, so a second pass cannot add them twice.
    const offered = takeCaptureHandoff();
    pruneQuantities();

    const run = async (): Promise<void> => {
      try {
        const open = await api.getOpenCaptureBatch();
        const opened =
          open ??
          (await api.startCaptureBatch({ clientBatchId: newId(), defaultLocationId: null }));

        const recovered = opened.sessions
          .filter(({ status }) => status !== "Committed" && status !== "Cancelled")
          .map((row) => recoveredLine(row, loadQuantity(owner, row.id) ?? "1", newId()));

        setLoad({ kind: "Ready", batch: opened });
        addLines([...recovered, ...(offered === null ? [] : linesFromHandoff(offered))]);
      } catch (caught) {
        if (offered !== null) revokePreviews(offered.photos);
        setLoad({
          kind: "Failed",
          message: messageFor(caught, "Goods in could not be opened. Try again."),
        });
      }
    };

    void run();
  }, [addLines, api, linesFromHandoff, owner]);

  // ---- Keeping what a person typed across a reload ---------------------------

  const quantitySignature = lines
    .filter((line) => line.sessionId !== null && line.phase !== "Added")
    .map((line) => `${line.sessionId ?? ""}:${line.quantity}:${line.session?.expiresAt ?? ""}`)
    .join("|");
  useEffect(() => {
    if (owner === "") return;
    for (const line of linesRef.current) {
      if (line.sessionId === null || line.phase === "Added") continue;
      const expiresAt =
        line.session?.expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      saveQuantity(owner, line.sessionId, expiresAt, line.quantity);
    }
  }, [owner, quantitySignature]);

  // ---- Telling the sidebar -----------------------------------------------------

  const queueSignature = lines.map((line) => `${line.id}:${line.phase}`).join(",");
  useEffect(() => {
    window.dispatchEvent(new Event(QUEUE_CHANGED_EVENT));
  }, [queueSignature]);

  // ---- Waiting for the server --------------------------------------------------

  /*
   * One listing per tick, however many lines are being read: the batch carries
   * every session's status, and the full session is only fetched for the ones
   * that have finished. Keyed on which lines are being read so a poll that
   * changes nothing never restarts the timer.
   */
  const readingIds = lines
    .filter((line) => line.phase === "Reading" && line.sessionId !== null)
    .map((line) => line.sessionId ?? "")
    .join(",");

  useEffect(() => {
    if (batchId === null || readingIds === "") {
      pollDelayRef.current = POLL_INITIAL_MS;
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const waiting = new Set(readingIds.split(","));

    const poll = async (): Promise<void> => {
      try {
        const current = await api.getCaptureBatch(batchId);
        if (cancelled) return;
        setConnectionLost(false);

        await Promise.all(
          current.sessions
            .filter(({ id, status }) => waiting.has(id) && isFinished(status))
            .map(async ({ id }) => {
              const line = linesRef.current.find((entry) => entry.sessionId === id);
              if (line === undefined) return;
              const session = await api.getCaptureSession(id);
              if (!cancelled) dispatch({ type: "SessionRead", id: line.id, session });
            }),
        );
        pollDelayRef.current = Math.min(pollDelayRef.current + POLL_BACKOFF_STEP_MS, POLL_MAX_MS);
      } catch {
        /* Said out loud, or a spinner would turn over a connection that has
         * gone away with nothing on screen ever mentioning it. */
        if (!cancelled) setConnectionLost(true);
      }
      if (!cancelled) timer = setTimeout(() => void poll(), pollDelayRef.current);
    };

    timer = setTimeout(() => void poll(), 0);
    return (): void => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, batchId, readingIds]);

  useEffect(
    () => (): void => {
      for (const line of linesRef.current) revokePreviews(line.photos);
    },
    [],
  );

  // ---- Putting things on the list ---------------------------------------------

  const photoFromFile = (
    file: File,
    ordinal: number,
    codes: ReturnType<typeof codesFrom>,
  ): CapturedPhoto => ({
    ordinal,
    file,
    previewUrl: URL.createObjectURL(file),
    sourceType: file.type,
    localCodes: codes,
  });

  const decodeCodes = useCallback(
    async (file: File, ordinal: number): Promise<ReturnType<typeof codesFrom>> => {
      const decoded = await provider.decode(file).catch(() => []);
      return codesFrom(decoded, ordinal, provider.readerVersion);
    },
    [provider],
  );

  /** A scanned or typed code that the catalogue knows. A second scan of the
   *  same item is one more of it, not a second line. */
  const receiveItem = useCallback(
    (item: ItemDetailView): void => {
      if (!item.isActive) {
        setNotice(`${item.name} is archived, so stock cannot be added to it.`);
        return;
      }
      setNotice(null);
      const same = linesRef.current.find(
        (line) =>
          line.phase === "Reviewed" &&
          line.sessionId === null &&
          line.choice?.kind === "ExistingItem" &&
          line.choice.itemId === item.id,
      );
      if (same !== undefined) {
        dispatch({
          type: "QuantityChanged",
          id: same.id,
          quantity: String((Number(same.quantity) || 0) + 1),
        });
        return;
      }
      addLines([newLine({ id: newId(), sessionKey: newId(), choice: selectionForItem(item) })]);
    },
    [addLines],
  );

  const receivePhotos = useCallback(
    (photos: readonly CapturedPhoto[]): void => {
      setNotice(null);
      addLines([newLine({ id: newId(), sessionKey: newId(), photos })]);
    },
    [addLines],
  );

  const receiveCode = useCallback(
    (code: string): void => {
      setNotice(null);
      addLines([newLine({ id: newId(), sessionKey: newId(), code })]);
    },
    [addLines],
  );

  /** Photographs chosen from the device: each one is its own item. */
  const addFiles = useCallback(
    async (files: readonly File[]): Promise<void> => {
      const usable = files.filter((file) => isAcceptedSource(file.type));
      if (usable.length < files.length) {
        setNotice("Some of those were not photos, so they were left out.");
      } else {
        setNotice(null);
      }
      if (usable.length === 0) return;

      setReadingFiles(true);
      try {
        for (const file of usable) {
          const codes = await decodeCodes(file, 1);
          const first = codes[0];
          if (first !== undefined) {
            try {
              receiveItem(await api.lookupItem(first.value));
              continue;
            } catch {
              // Not a code the catalogue knows: keep the photograph, and the code with it.
            }
          }
          receivePhotos([photoFromFile(file, 1, codes)]);
        }
      } finally {
        setReadingFiles(false);
      }
    },
    [api, decodeCodes, receiveItem, receivePhotos],
  );

  const handleFileInput = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    if (files.length > 0) void addFiles(files);
  };

  /** Another angle of something already on the list. The old reading is stale. */
  const attachPhotos = useCallback(
    async (line: GoodsLine, files: readonly File[]): Promise<void> => {
      const usable = files.filter((file) => isAcceptedSource(file.type));
      const have = line.photos.length;
      const room = CAPTURE_MAX_PHOTOS - have;
      const accepted = usable.slice(0, Math.max(room, 0));
      if (accepted.length < files.length) {
        setNotice(`A line can hold at most ${String(CAPTURE_MAX_PHOTOS)} photos.`);
      }
      if (accepted.length === 0) return;

      const ordinals = nextOrdinals(
        line.photos.map((photo) => photo.ordinal),
        accepted.length,
      );
      const photos = await Promise.all(
        accepted.map(async (file, index) => {
          const ordinal = ordinals[index] ?? index + 1;
          return photoFromFile(file, ordinal, await decodeCodes(file, ordinal));
        }),
      );
      if (line.sessionId !== null)
        void api.cancelCaptureSession(line.sessionId).catch(() => undefined);
      dispatch({ type: "PhotosAttached", id: line.id, photos, sessionKey: newId() });
    },
    [api, decodeCodes],
  );

  const removeLine = useCallback(
    (line: GoodsLine): void => {
      revokePreviews(line.photos);
      entryKeepers.delete(line.id);
      manualKeepers.delete(line.id);
      if (line.sessionId !== null && line.phase !== "Added") {
        clearQuantity(owner, line.sessionId);
        void api.cancelCaptureSession(line.sessionId).catch(() => undefined);
      }
      dispatch({ type: "LineRemoved", id: line.id });
    },
    [api, entryKeepers, manualKeepers, owner],
  );

  const readAgain = useCallback(
    (line: GoodsLine): void => {
      if (line.sessionId !== null)
        void api.cancelCaptureSession(line.sessionId).catch(() => undefined);
      dispatch({ type: "ReadAgain", id: line.id, sessionKey: newId() });
    },
    [api],
  );

  // ---- The Identify press ------------------------------------------------------

  const sendLines = useCallback(
    async (targets: readonly GoodsLine[]): Promise<void> => {
      if (batchId === null || targets.length === 0) return;

      setSending(true);
      setNotice(null);
      dispatch({ type: "SendingStarted", ids: targets.map((line) => line.id) });

      await runLimited(targets, SEND_CONCURRENCY, async (line) => {
        try {
          const sessionId = await sendLine(api, imagePipeline, batchId, line);
          dispatch({ type: "Sent", id: line.id, sessionId });
        } catch (caught) {
          const failure = caught instanceof SendFailure ? caught : null;
          const stray = failure?.sessionId ?? null;
          if (stray !== null) void api.cancelCaptureSession(stray).catch(() => undefined);
          dispatch({
            type: "SendFailed",
            id: line.id,
            message: failure?.message ?? "Those photos could not be sent. Try again.",
            sessionKey: newId(),
          });
        }
      });
      setSending(false);
    },
    [api, batchId, imagePipeline],
  );

  const identify = useCallback(
    (): Promise<void> => sendLines(summarise(linesRef.current).toIdentify),
    [sendLines],
  );

  /**
   * "Try again" on one line whose photographs did not go, or whose reading the
   * AI provider could not give. It is a press like Identify, so it is the same
   * paid action a person chose on purpose, never something the page does itself.
   * A new session key makes the server treat it as a fresh attempt rather than
   * replaying the failed one.
   */
  const retryLine = useCallback(
    (line: GoodsLine): void => {
      if (line.sessionId !== null)
        void api.cancelCaptureSession(line.sessionId).catch(() => undefined);
      const sessionKey = newId();
      dispatch({ type: "ReadAgain", id: line.id, sessionKey });
      void sendLines([{ ...line, sessionId: null, session: null, sessionKey }]);
    },
    [api, sendLines],
  );

  // ---- The Add press -------------------------------------------------------------

  const duplicateFor = useCallback(
    async (partNumber: string): Promise<GoodsLine["duplicateOf"]> => {
      try {
        const item = await api.lookupItem(partNumber);
        return {
          itemId: item.id,
          name: item.name,
          reference: item.reference,
          unit: item.unit,
          onHand: item.onHand,
        };
      } catch {
        return null;
      }
    },
    [api],
  );

  const addReady = useCallback(async (): Promise<void> => {
    if (batchId === null) return;
    if (store === undefined) return;
    const targets = summarise(linesRef.current).ready;
    if (targets.length === 0) return;

    setAdding(true);
    setNotice(null);
    dispatch({ type: "AddStarted", ids: targets.map((line) => line.id) });

    await runLimited(targets, ADD_CONCURRENCY, async (line) => {
      try {
        let sessionId = line.sessionId;
        if (sessionId === null || line.session?.status !== "ReviewReady") {
          // A catalogue match or a typed name has no photographs to read, so it
          // rides on a session of its own with none.
          const keeper = manualKeepers.get(line.id) ?? createIdempotencyKeeper();
          manualKeepers.set(line.id, keeper);
          const started = await startManualSession(api, batchId, keeper.keyFor({ line: line.id }));
          sessionId = started.id;
        }

        const command = commitCommand(line, sessionId, store.id, openingCount);
        if (command === null) return;
        const keeper = entryKeepers.get(line.id) ?? createIdempotencyKeeper();
        entryKeepers.set(line.id, keeper);
        const result = await api.commitCaptureEntry(batchId, {
          ...command,
          clientEntryId: keeper.keyFor(command),
        });

        revokePreviews(line.photos);
        clearQuantity(owner, sessionId);
        dispatch({
          type: "AddSucceeded",
          id: line.id,
          summary: `${line.quantity} ${result.item.unit} of ${result.item.name} added to ${storeName}`,
        });
      } catch (caught) {
        const partNumber = caught instanceof ApiError ? caught.fieldError("partNumber") : undefined;
        const part = line.choice?.kind === "NewItem" ? line.choice.partNumber : null;
        const duplicate =
          partNumber !== undefined && part !== null ? await duplicateFor(part) : null;
        dispatch({
          type: "AddRefused",
          id: line.id,
          message:
            partNumber ?? messageFor(caught, "That could not be added. Nothing was changed."),
          ...(duplicate === null ? {} : { duplicateOf: duplicate }),
        });
      }
    });

    setAdding(false);
    window.dispatchEvent(new Event(QUEUE_CHANGED_EVENT));
  }, [
    api,
    batchId,
    duplicateFor,
    entryKeepers,
    manualKeepers,
    openingCount,
    owner,
    store,
    storeName,
  ]);

  // ---- Rendering ------------------------------------------------------------------

  const changeUseAi = (value: boolean): void => {
    setChosenUseAi(value);
    saveUseAi(owner, value);
  };

  const changeStore = (id: string): void => {
    setChosenStore(id);
    saveReceivingStore(owner, id);
  };

  const identifyCaption = ((): string => {
    const photos = summary.toIdentify.reduce((sum, line) => sum + line.photos.length, 0);
    const what = `${String(photos)} ${plural(photos, "photo", "photos")}`;
    if (aiOff)
      return "AI is not set up on this installation, so photos cannot be read. Type the names in instead.";
    if (aiLimit)
      return "The monthly AI limit has been reached, so photos cannot be read until it resets or is raised.";
    const where =
      ai?.providerHost !== undefined && ai.providerHost !== null && ai.model !== null
        ? `${ai.providerHost} (${ai.model})`
        : "the recognition service";
    return `Pressing this sends ${what} to ${where} and uses AI credit. Each photo is read once. Barcodes the catalogue knows are free and are not sent.`;
  })();

  const heldWithoutAi = aiOff || aiLimit || !useAi;
  const showFooter =
    (useAi && summary.toIdentify.length > 0) ||
    summary.ready.length > 0 ||
    summary.awaitingYes.length > 1;

  return (
    <Box sx={{ pb: 4 }}>
      <PageHeader
        eyebrow="Stock"
        title="Goods in"
        description="Photograph or scan what has arrived. Anything StockControl already knows is filled in; you only deal with the rest."
        actions={
          returnChat === null ? undefined : (
            <Button
              component={RouterLink}
              to={`/assistant?chat=${encodeURIComponent(returnChat)}`}
              startIcon={<ArrowBackRounded />}
            >
              Back to the conversation
            </Button>
          )
        }
      />

      {load.kind === "Loading" && <LoadingRows rows={3} label="Opening Goods in" />}
      {load.kind === "Failed" && (
        <ErrorState
          error={new ApiError(0, "capture.unavailable", load.message)}
          onRetry={() => window.location.reload()}
        />
      )}

      {load.kind === "Ready" && (
        <Stack spacing={2}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Stack spacing={1.5}>
              <FormControl
                size="small"
                fullWidth
                sx={{ maxWidth: 420 }}
                error={store === undefined && summary.ready.length > 0}
              >
                <InputLabel id="receiving-store-label" shrink>
                  Receiving into
                </InputLabel>
                <Select
                  labelId="receiving-store-label"
                  label="Receiving into"
                  notched
                  value={store === undefined ? "" : store.id}
                  onChange={(event) => changeStore(event.target.value)}
                  displayEmpty
                  renderValue={() => (store === undefined ? "Choose a store" : storeName)}
                >
                  {stores.map((entry) => (
                    <MenuItem key={entry.id} value={entry.id}>
                      {entry.path || entry.name}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <FormControlLabel
                control={
                  <Switch
                    checked={useAi}
                    disabled={aiOff}
                    onChange={(event) => changeUseAi(event.target.checked)}
                  />
                }
                label="Use AI to read photos"
              />
              {!useAi && !aiOff && (
                <Typography variant="body2" color="text.secondary">
                  Photos stay on this device and are never sent. Type what each one is. This is
                  remembered on this browser.
                </Typography>
              )}
              <FormControlLabel
                control={
                  <Switch
                    checked={openingCount}
                    onChange={(event) => setOpeningCount(event.target.checked)}
                  />
                }
                label="These are already on the shelf (first count)"
              />
              {openingCount && (
                <Typography variant="body2" color="text.secondary">
                  Sets the starting count for each item in this store. An item that already has
                  stock here is refused, so it cannot be counted twice.
                </Typography>
              )}

              <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                <Button
                  variant="contained"
                  size="large"
                  startIcon={<QrCodeScannerRounded />}
                  onClick={() => setScanning(true)}
                >
                  Scan or photograph
                </Button>
                <Button
                  component="label"
                  size="large"
                  variant="outlined"
                  disabled={readingFiles}
                  startIcon={
                    readingFiles ? <CircularProgress size={18} /> : <PhotoLibraryRounded />
                  }
                >
                  Choose photos
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    data-testid="goods-photo-input"
                    onChange={handleFileInput}
                  />
                </Button>
              </Stack>
            </Stack>
          </Paper>

          {notice !== null && (
            <Alert severity="warning" onClose={() => setNotice(null)}>
              {notice}
            </Alert>
          )}
          {connectionLost && (
            <Alert severity="warning">
              StockControl cannot be reached right now. Still trying; nothing has been lost.
            </Alert>
          )}

          {lines.length === 0 ? (
            <Paper variant="outlined" sx={{ p: 4, textAlign: "center" }}>
              <Typography variant="h4" component="p" sx={{ mb: 0.5 }}>
                Nothing on the list yet
              </Typography>
              <Typography color="text.secondary">
                Scan a barcode, or photograph an item. Add as many as arrived; they all go in with
                one press at the end.
              </Typography>
            </Paper>
          ) : (
            <Stack spacing={1.25} component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
              {lines.map((line) => (
                <li key={line.id}>
                  <GoodsInLine
                    line={line}
                    canIdentify={!heldWithoutAi}
                    onQuantity={(quantity) =>
                      dispatch({ type: "QuantityChanged", id: line.id, quantity })
                    }
                    onRemove={() => removeLine(line)}
                    onChoose={(selection) => dispatch({ type: "Chosen", id: line.id, selection })}
                    onAccept={() => dispatch({ type: "Accepted", id: line.id })}
                    onAttachPhotos={(files) => void attachPhotos(line, files)}
                    onReadAgain={() => readAgain(line)}
                    onRetry={() => retryLine(line)}
                    onTypeInstead={(selection) =>
                      dispatch({ type: "TypedInstead", id: line.id, selection })
                    }
                    retryDisabled={sending || adding}
                    onUseExisting={() => {
                      if (line.duplicateOf !== null) {
                        dispatch({
                          type: "Chosen",
                          id: line.id,
                          selection: selectionForItem({
                            id: line.duplicateOf.itemId,
                            name: line.duplicateOf.name,
                            reference: line.duplicateOf.reference,
                            unit: line.duplicateOf.unit,
                            onHand: line.duplicateOf.onHand,
                          }),
                        });
                      }
                    }}
                    onAddAnyway={() => dispatch({ type: "DuplicateAcknowledged", id: line.id })}
                  />
                </li>
              ))}
            </Stack>
          )}

          {summary.added > 0 && (
            <Box>
              <Button onClick={() => dispatch({ type: "AddedCleared" })}>
                Clear the {String(summary.added)} added {plural(summary.added, "line", "lines")}
              </Button>
            </Box>
          )}
        </Stack>
      )}

      {showFooter && (
        <Paper
          elevation={8}
          role="region"
          aria-label="What happens next"
          sx={{
            /* Sticky rather than fixed: it stays under the thumb while the
             * list scrolls, and sits after the last line when the list is
             * short, so it never covers the thing being read. */
            position: "sticky",
            bottom: 0,
            mt: 2,
            p: 2,
            zIndex: (theme) => theme.zIndex.appBar - 1,
            borderRadius: 2,
          }}
        >
          <Stack spacing={1.25}>
            {useAi && summary.toIdentify.length > 0 && (
              <Box>
                <Button
                  fullWidth
                  size="large"
                  variant={summary.ready.length > 0 ? "outlined" : "contained"}
                  startIcon={sending ? <CircularProgress size={18} /> : <AutoAwesomeRounded />}
                  disabled={sending || adding || heldWithoutAi}
                  onClick={() => void identify()}
                >
                  Identify {String(summary.toIdentify.length)} with AI
                </Button>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: "block", mt: 0.5 }}
                >
                  {identifyCaption}
                </Typography>
              </Box>
            )}

            {summary.awaitingYes.length > 1 && (
              <Button
                fullWidth
                size="large"
                variant={summary.ready.length > 0 ? "outlined" : "contained"}
                disabled={adding || sending}
                onClick={() => dispatch({ type: "AcceptedAll" })}
              >
                Yes, these {String(summary.awaitingYes.length)} look right
              </Button>
            )}

            {summary.ready.length > 0 && (
              <Button
                fullWidth
                size="large"
                variant="contained"
                color="success"
                disabled={adding || sending || store === undefined}
                startIcon={adding ? <CircularProgress size={18} color="inherit" /> : undefined}
                onClick={() => void addReady()}
              >
                {`Add ${String(summary.ready.length)} ${plural(summary.ready.length, "item", "items")}${
                  store === undefined ? "" : ` to ${storeName}`
                }`}
              </Button>
            )}

            {summary.ready.length > 0 && store === undefined && (
              <Typography variant="body2" color="error" role="alert">
                Choose which store these are going into, at the top of the page.
              </Typography>
            )}

            {(summary.working > 0 || summary.needAttention.length > 0) && (
              <Typography variant="body2" color="text.secondary" role="status">
                {[
                  summary.working > 0 ? `${String(summary.working)} still being read` : null,
                  summary.needAttention.length > 0
                    ? `${String(summary.needAttention.length)} ${plural(summary.needAttention.length, "needs", "need")} a look first`
                    : null,
                ]
                  .filter((part) => part !== null)
                  .join(" · ")}
              </Typography>
            )}
          </Stack>
        </Paper>
      )}

      {scanning && (
        <ScanSheet
          open
          onClose={() => setScanning(false)}
          receiving={{ onMatch: receiveItem, onPhotos: receivePhotos, onCode: receiveCode }}
          {...(barcodeProvider === undefined ? {} : { barcodeProvider })}
        />
      )}
    </Box>
  );
}

const isFinished = (status: string): boolean =>
  status === "ReviewReady" || status === "Failed" || status === "Cancelled" || status === "Expired";

function codesFrom(
  decoded: readonly { readonly value: string; readonly symbology: string }[],
  ordinal: number,
  readerVersion: string,
): readonly {
  readonly value: string;
  readonly symbology: string;
  readonly imageOrdinal: number;
  readonly readerVersion: string;
}[] {
  return decoded.map((code) => ({
    value: code.value,
    symbology: code.symbology,
    imageOrdinal: ordinal,
    readerVersion,
  }));
}

export { selectionName };

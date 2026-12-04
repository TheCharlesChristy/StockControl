import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import { Alert, Box, Button, LinearProgress, Stack, Typography } from "@mui/material";
import type {
  CaptureUploadGrant,
  CommitCaptureEntryRequest,
  LocationView,
  ItemDetailView,
  RecognitionSessionSummaryView,
  StockCaptureBatchView,
} from "@stockcontrol/contracts";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { ApiError } from "../../api/ApiClient";
import { useAuth } from "../../auth/AuthContext";
import { useApi, useResource } from "../../api/ApiContext";
import { LoadingRows } from "../../components/DataStates";
import type { BarcodeProvider } from "../scan/barcode/provider";
import { revokePreviews, type CapturedPhoto } from "../scan/photo-tray";
import { ScanSheet } from "../scan/ScanSheet";
import { CandidateReview, selectionForReviewSuggestion } from "./CandidateReview";
import { ReviewQueue } from "./ReviewQueue";
import {
  captureReducer,
  initialCaptureStage,
  type ReceiptDraft,
  type ReceiptSelection,
  type SavedReceipt,
} from "./capture-reducer";
import {
  clearCaptureProgress,
  loadCaptureProgress,
  saveCaptureProgress,
  loadReceipt,
  loadOpeningCount,
  saveOpeningCount,
  loadShelf,
  saveShelf,
  saveReceipt,
  clearReceipt,
  pruneReceipts,
  receiptStore,
  rememberReceiptStore,
} from "./capture-storage";
import { takeCaptureHandoff, type CaptureHandoff } from "./handoff";
import { createIdempotencyKeeper } from "./idempotency";
import { QUEUE_CHANGED_EVENT } from "./queue-events";
import { ReceiptPhotoHandoff, ReceiptPhotoPreviews } from "./ReceiptPhotoHandoff";
import { ReceiptConfirmation } from "./ReceiptConfirmation";
import { RecognitionProgress } from "./RecognitionProgress";
import {
  isShelfQuantity,
  ShelfCountEntry,
  ShelfPicker,
  ShelfSummary,
  type ShelfCounts,
} from "./ShelfCount";
import { SendingPhotos } from "./SendingPhotos";
import { SessionUnavailable } from "./SessionUnavailable";
import { CaptureSuccess } from "./CaptureSuccess";
import {
  CaptureUploadError,
  normaliseImage,
  SourceImageRejectedError,
  uploadToGrant,
  type NormalisedImage,
} from "./upload/normalise";

const POLL_INITIAL_MS = 2_000;
const POLL_MAX_MS = 10_000;
const POLL_BACKOFF_STEP_MS = 1_000;

/*
 * `messageFor` used to trust only ApiError, which quietly threw away the two
 * most useful messages the upload leg produces — "that photograph is too
 * large" and "check your connection" — and replaced both with a generic line
 * that tells the person nothing they can act on.
 */
const messageFor = (caught: unknown, fallback: string): string =>
  caught instanceof ApiError ||
  caught instanceof SourceImageRejectedError ||
  caught instanceof CaptureUploadError
    ? caught.message
    : fallback;

const newClientId = (): string => crypto.randomUUID();

/*
 * There is no stepper. It counted Photos, Suggestions and Confirm, and the
 * first of those now happens in the scan sheet before this page is reached —
 * a progress indicator whose first step is always already done, on a screen
 * that can also be showing a queue of four unrelated items, was measuring
 * nothing the reader could act on.
 */

/**
 * The decode/encode/PUT leg, injectable for the same reason `BarcodeProvider`
 * is: none of it exists in jsdom, and without a seam the whole upload journey
 * can only be tested by not testing it — which is how it came to ship with a
 * loop in it.
 */
export interface CaptureImagePipeline {
  normalise(source: File): Promise<NormalisedImage>;
  upload(grant: CaptureUploadGrant, image: NormalisedImage): Promise<void>;
}

const defaultImagePipeline: CaptureImagePipeline = {
  normalise: (source) => normaliseImage(source),
  upload: (grant, image) => uploadToGrant(grant, image),
};

/**
 * The delivery being booked in: what has already gone into stock, what is
 * still being identified, and what is waiting to be checked.
 *
 * Scanner photos and Assistant attachments are held in memory until the user
 * chooses recognition or opens a manual receipt. Only the editable receipt
 * is saved locally, indexed by its server session.
 */
export interface StockCapturePageProps {
  /** Overrides the real camera/decoder wiring in tests. */
  readonly barcodeProvider?: BarcodeProvider;
  readonly imagePipeline?: CaptureImagePipeline;
}

type PendingShelfEntry =
  | { readonly kind: "Known"; readonly item: ItemDetailView; readonly locationId: string }
  | {
      readonly kind: "Photo";
      readonly photos: readonly CapturedPhoto[];
      readonly locationId: string;
    };

function receiptCommand(
  sessionId: string,
  selection: ReceiptSelection,
  draft: ReceiptDraft,
): Omit<CommitCaptureEntryRequest, "clientEntryId"> {
  const { kind, candidateId } = selection;
  return {
    sessionId,
    selection:
      kind === "ExistingItem"
        ? { kind, candidateId, itemId: selection.itemId }
        : {
            kind,
            candidateId,
            reference: selection.reference,
            name: selection.name,
            unit: selection.unit,
            barcode: selection.barcode,
            partNumber: selection.partNumber,
          },
    quantity: draft.quantity,
    locationId: draft.locationId,
    acknowledgedDuplicatePartNumber: draft.acknowledgedDuplicatePartNumber,
    ...(draft.openingCount === true ? { openingCount: true } : {}),
  };
}

export function StockCapturePage({
  barcodeProvider,
  imagePipeline = defaultImagePipeline,
}: StockCapturePageProps = {}): ReactElement {
  const api = useApi();
  const owner = useAuth().user?.id ?? "";
  const [photoOffer, setPhotoOffer] = useState<CaptureHandoff | null>(null);
  const [assistantSuggestion, setAssistantSuggestion] = useState<{
    sessionId: string;
    offer: Pick<CaptureHandoff, "name" | "partNumber">;
  } | null>(null);
  const nextSuggestion = useRef<Pick<CaptureHandoff, "name" | "partNumber"> | null>(null);
  const [returnChat, setReturnChat] = useState<string | null>(null);
  const [manualPhotos, setManualPhotos] = useState<readonly CapturedPhoto[]>([]);
  const [startingManual, setStartingManual] = useState(false);
  const manualStart = useRef(createIdempotencyKeeper()).current;
  const manualPreview = useRef<readonly CapturedPhoto[]>([]);
  const mounted = useRef(false);
  const pendingHandoff = useRef<CaptureHandoff | null>(null);
  const offerPreview = useRef<readonly CapturedPhoto[]>([]);
  const [stage, dispatch] = useReducer(captureReducer, initialCaptureStage);
  const startedRef = useRef(false);
  const photosRef = useRef<readonly CapturedPhoto[]>([]);
  const pollDelayRef = useRef(POLL_INITIAL_MS);
  const [scanning, setScanning] = useState(false);
  const [batchActionError, setBatchActionError] = useState<string | null>(null);
  const [batchNotice, setBatchNotice] = useState<string | null>(null);
  const [defaultLocationId, setDefaultLocationId] = useState("");
  const [shelfId, setShelfId] = useState("");
  const [choosingShelf, setChoosingShelf] = useState(false);
  const [shelfEntry, setShelfEntry] = useState<PendingShelfEntry | null>(null);
  const shelfEntryRef = useRef<PendingShelfEntry | null>(null);
  const openingUpload = useRef<{ draft: ReceiptDraft; scanNext: boolean } | null>(null);
  const [bookingShelf, setBookingShelf] = useState(false);
  const [checkNonce, setCheckNonce] = useState(0);

  /*
   * Specification section 12. Both keys are held rather than minted per
   * attempt: a retry after a lost response must be recognisable to the server
   * as the same command, or one delivery becomes two stock receipts.
   */
  const sessionKeys = useRef(createIdempotencyKeeper()).current;
  const entryKeys = useRef(createIdempotencyKeeper()).current;

  const loadLocations = useCallback((signal: AbortSignal) => api.listLocations(signal), [api]);
  const locations = useResource(loadLocations);
  const locationList: readonly LocationView[] = locations.data?.locations ?? [];
  const shelf = locationList.find(
    (location) => location.id === shelfId && location.kind === "Store" && location.isActive,
  );
  const shelfName = shelf?.path || shelf?.name || "";

  /** Opens a recognition session for photographs already opted in to. Takes
   *  the batch and photographs rather than reading the stage, so a retry sends
   *  exactly what failed. */
  const sendPhotos = useCallback(
    (batch: StockCaptureBatchView, photos: readonly CapturedPhoto[]): void => {
      const localCodes = photos.flatMap((photo) => photo.localCodes);
      const clientSessionId = sessionKeys.keyFor({
        batchId: batch.id,
        photoCount: photos.length,
        localCodes,
      });

      api
        .startCaptureSession({
          clientSessionId,
          batchId: batch.id,
          photoCount: photos.length,
          localCodes,
        })
        .then(({ session }) => {
          const suggestion = nextSuggestion.current;
          if (suggestion !== null)
            setAssistantSuggestion({ sessionId: session.id, offer: suggestion });
          nextSuggestion.current = null;
          const count = openingUpload.current;
          if (count !== null) saveOpeningCount(owner, session.id, session.expiresAt, count.draft);
          saveCaptureProgress({ batchId: batch.id, sessionId: session.id });
          pollDelayRef.current = POLL_INITIAL_MS;
          dispatch({ type: "SessionStarted", session, totalCount: photos.length });
        })
        .catch((caught: unknown) => {
          dispatch({
            type: "SessionSubmitFailed",
            message: messageFor(caught, "The session could not be started."),
          });
        });
    },
    [api, owner, sessionKeys],
  );

  const startItem = useCallback(
    (
      batch: StockCaptureBatchView,
      photos: readonly CapturedPhoto[],
      count?: { draft: ReceiptDraft; scanNext: boolean },
    ): void => {
      openingUpload.current = count ?? null;
      photosRef.current = photos;
      sessionKeys.reset();
      setScanning(false);
      setBatchActionError(null);
      setBatchNotice(null);
      /* Whatever was open is no longer what a reload should reopen: the
       * person has moved on to a new item, and the old one keeps running
       * server-side either way. */
      saveCaptureProgress({ batchId: batch.id, sessionId: null });
      dispatch({ type: "PhotosOffered", batch, photos });
      sendPhotos(batch, photos);
    },
    [sendPhotos, sessionKeys],
  );

  const acceptHandoff = useCallback(
    (batch: StockCaptureBatchView): void => {
      const offered = pendingHandoff.current;
      if (offered === null) return;
      pendingHandoff.current = null;
      if (offered.identify) {
        startItem(batch, offered.photos);
      } else {
        if (offered.conversationId !== undefined) setReturnChat(offered.conversationId);
        setPhotoOffer(offered);
        offerPreview.current = offered.photos;
      }
    },
    [startItem],
  );

  // Recovers the durable server-side queue, using the locally remembered
  // session when possible. Runs exactly once per mount.
  useEffect(() => {
    if (owner === "" || startedRef.current) return;
    startedRef.current = true;

    const progress = loadCaptureProgress();
    /*
     * Photographs handed over by the scan sheet on the way here. Read once,
     * before anything awaits, so a second pass cannot queue them twice.
     */
    const offered = takeCaptureHandoff();
    pendingHandoff.current = offered;
    pruneReceipts();

    /** Shows the batch, then either sends photographs just handed over or
     *  reopens whatever was in progress — the newer intention wins. */
    const settle = async (
      batch: StockCaptureBatchView,
      sessionId: string | null,
    ): Promise<void> => {
      dispatch({ type: "BatchReady", batch });
      saveCaptureProgress({ batchId: batch.id, sessionId: offered === null ? sessionId : null });
      setDefaultLocationId(receiptStore(owner, batch.id, batch.defaultLocationId ?? ""));
      setShelfId(loadShelf(owner, batch.id));

      if (offered !== null) {
        acceptHandoff(batch);
        return;
      }

      if (sessionId !== null) {
        const session = await api.getCaptureSession(sessionId);
        dispatch({
          type: "SessionResumed",
          batch,
          session,
          receipt: loadReceipt(owner, session.id),
        });
      }
    };

    const startFreshBatch = async (): Promise<void> => {
      try {
        const batch = await api.startCaptureBatch({
          clientBatchId: newClientId(),
          defaultLocationId: null,
        });
        await settle(batch, null);
      } catch (caught) {
        dispatch({
          type: "BatchStartFailed",
          message: messageFor(caught, "A capture batch could not be started."),
        });
      }
    };

    const showBatch = async (
      batch: StockCaptureBatchView,
      sessionId: string | null,
    ): Promise<boolean> => {
      if (batch.status !== "Open") return false;
      await settle(batch, sessionId);
      return true;
    };

    const resume = async (): Promise<void> => {
      if (progress !== null) {
        try {
          const batch = await api.getCaptureBatch(progress.batchId);
          if (await showBatch(batch, progress.sessionId)) return;
        } catch {
          // Fall through to the authoritative open-queue lookup.
        }
        clearCaptureProgress();
      }

      try {
        const openBatch = await api.getOpenCaptureBatch();
        if (openBatch !== null) {
          await showBatch(openBatch, null);
          if (progress !== null) {
            setBatchNotice(
              "The last item could not be reopened, so the rest of your recognition queue is shown instead.",
            );
          }
          return;
        }

        if (progress !== null) {
          setBatchNotice(
            "The queue you had open could not be reopened. Anything already added to stock is safe.",
          );
        }
        await startFreshBatch();
      } catch (caught) {
        dispatch({
          type: "BatchStartFailed",
          message: messageFor(caught, "Your capture queue could not be opened."),
        });
      }
    };

    void resume();
  }, [acceptHandoff, api, owner]);

  /*
   * The upload leg, specification section 10: normalise every photo, request
   * one grant per photo, PUT each in turn, then tell the server every upload
   * landed. Barcode evidence is retained, but never skips this upload leg.
   *
   * Keyed on the session's identity, never on `stage` itself. This effect
   * dispatches `UploadProgressed` after every photograph, and `stage` in the
   * dependency array meant each of those dispatches tore the effect down and
   * started it again: the restart asked for a second set of upload grants,
   * whose freshly minted image ids the first request had never persisted, and
   * every PUT after the first 404ed. Nothing below may depend on a value that
   * this effect's own dispatches change.
   */
  const uploadingSessionId = stage.kind === "Uploading" ? stage.session.id : null;
  const uploadingBatch = stage.kind === "Uploading" ? stage.batch : null;

  useEffect(() => {
    if (uploadingSessionId === null || uploadingBatch === null) return;

    let cancelled = false;
    // Read through a function, not the variable directly: TypeScript narrows
    // a captured `let` to a constant across every `await` below, since
    // nothing in this function's own body reassigns it — the reassignment
    // lives in the effect's cleanup closure instead, and a call is opaque to
    // that narrowing.
    const isCancelled = (): boolean => cancelled;
    const photos = photosRef.current;

    const run = async (): Promise<void> => {
      try {
        const normalised = await Promise.all(
          photos.map((photo) => imagePipeline.normalise(photo.file)),
        );
        if (isCancelled()) return;

        const { grants } = await api.requestCaptureUploads(uploadingSessionId, {
          images: normalised.map((image, index) => ({
            ordinal: photos[index]?.ordinal ?? index + 1,
            mediaType: image.mediaType,
            byteLength: image.byteLength,
            sha256: image.sha256,
            width: image.width,
            height: image.height,
          })),
        });
        if (isCancelled()) return;

        const grantByOrdinal = new Map(grants.map((grant) => [grant.ordinal, grant]));
        let uploadedCount = 0;

        for (const [index, image] of normalised.entries()) {
          const ordinal = photos[index]?.ordinal ?? index + 1;
          const grant = grantByOrdinal.get(ordinal);
          /* Skipping silently would leave the server holding a row with no
           * bytes behind it, and the failure would not surface until the
           * worker went looking for the object. */
          if (grant === undefined) {
            throw new CaptureUploadError("That photograph could not be sent. Try again.", false);
          }

          await imagePipeline.upload(grant, image);
          uploadedCount += 1;
          if (!isCancelled()) dispatch({ type: "UploadProgressed", uploadedCount });
        }
        if (isCancelled()) return;

        const uploadedImageIds = [...grantByOrdinal.values()].map((grant) => grant.imageId);
        const completed = await api.completeCaptureUploads(uploadingSessionId, {
          uploadedImageIds,
        });
        if (!isCancelled()) {
          revokePreviews(photos);
          photosRef.current = [];
          const count = openingUpload.current;
          openingUpload.current = null;
          if (count !== null) {
            saveCaptureProgress({ batchId: uploadingBatch.id, sessionId: null });
            // Show the queued item immediately so the user can move on while it is identified.
            const session = { ...completed, thumbnailUrl: null, bestGuess: null, problem: null };
            dispatch({
              type: "ReturnToBatch",
              batch: {
                ...uploadingBatch,
                sessions: [
                  session,
                  ...uploadingBatch.sessions.filter(({ id }) => id !== session.id),
                ],
              },
            });
            if (count.scanNext) setScanning(true);
          } else {
            dispatch({ type: "UploadsCompleted", session: completed });
          }
        }
      } catch (caught) {
        if (!isCancelled()) {
          dispatch({
            type: "UploadFailed",
            photos,
            message: messageFor(caught, "The photographs could not be uploaded."),
          });
        }
      }
    };

    void run();
    return (): void => {
      cancelled = true;
    };
  }, [api, imagePipeline, uploadingBatch, uploadingSessionId]);

  // Durable status polling, specification section 10: checked immediately on
  // arrival, then an expanding interval from 2s to 10s. Keyed only on the
  // session id so a poll response updating the stage in place never restarts
  // the timer.
  const awaitingSessionId = stage.kind === "AwaitingRecognition" ? stage.session.id : null;

  useEffect(() => {
    if (awaitingSessionId === null) {
      pollDelayRef.current = POLL_INITIAL_MS;
      return;
    }

    let cancelled = false;
    let firstCheck = true;

    const poll = (): void => {
      if (cancelled) return;
      api
        .getCaptureSession(awaitingSessionId)
        .then((session) => {
          if (!cancelled) dispatch({ type: "SessionPolled", session });
        })
        .catch(() => {
          /* Swallowing this left a progress bar turning over a connection
           * that had gone away, with nothing on screen ever saying so. */
          if (!cancelled) dispatch({ type: "SessionCheckFailed" });
        })
        .finally(() => {
          if (cancelled) return;
          if (!firstCheck) {
            pollDelayRef.current = Math.min(
              pollDelayRef.current + POLL_BACKOFF_STEP_MS,
              POLL_MAX_MS,
            );
          }
          firstCheck = false;
          timer = setTimeout(poll, pollDelayRef.current);
        });
    };

    let timer = setTimeout(poll, 0);
    return (): void => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, awaitingSessionId, checkNonce]);

  // The queue itself refreshes while it is on screen, so several independently
  // processing items move to "Ready to review" without opening each one.
  const overviewBatchId = stage.kind === "BatchOverview" ? stage.batch.id : null;
  useEffect(() => {
    if (overviewBatchId === null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const refresh = (): void => {
      api
        .getCaptureBatch(overviewBatchId)
        .then((batch) => {
          if (!cancelled) dispatch({ type: "BatchRefreshed", batch });
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) timer = setTimeout(refresh, 5_000);
        });
    };

    timer = setTimeout(refresh, 5_000);
    return (): void => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, overviewBatchId]);

  useEffect(() => {
    return (): void => {
      revokePreviews(photosRef.current);
    };
  }, []);

  /*
   * The sidebar's count is the shell's, not this page's. Telling it when the
   * queue's contents have moved keeps the number beside the page from
   * disagreeing with the page for as long as its own timer takes to notice.
   */
  const queueSignature =
    stage.kind === "BatchOverview"
      ? stage.batch.sessions.map((entry) => `${entry.id}:${entry.status}`).join(",")
      : null;
  useEffect(() => {
    if (queueSignature !== null) window.dispatchEvent(new Event(QUEUE_CHANGED_EVENT));
  }, [queueSignature]);

  /** Opens an empty queue, forgetting anything the last one held. */
  const openFreshQueue = useCallback(
    (notice: string | null): Promise<void> => {
      clearCaptureProgress();
      setBatchActionError(null);
      entryKeys.reset();
      sessionKeys.reset();

      return api
        .startCaptureBatch({ clientBatchId: newClientId(), defaultLocationId: null })
        .then((batch) => {
          saveCaptureProgress({ batchId: batch.id, sessionId: null });
          setDefaultLocationId(receiptStore(owner, batch.id, batch.defaultLocationId ?? ""));
          setShelfId(loadShelf(owner, batch.id));
          startedRef.current = true;
          setBatchNotice(notice);
          dispatch({ type: "BatchReady", batch });
          acceptHandoff(batch);
        })
        .catch((caught: unknown) => {
          startedRef.current = true;
          dispatch({
            type: "BatchStartFailed",
            message: messageFor(caught, "The queue could not be opened."),
          });
        });
    },
    [acceptHandoff, api, entryKeys, owner, sessionKeys],
  );

  /** Takes a session out of the queue without opening it, which is the whole
   *  point of a queue you can manage. */
  const removeSession = useCallback(
    (summary: RecognitionSessionSummaryView): void => {
      if (stage.kind !== "BatchOverview") return;
      const { batch } = stage;
      setBatchActionError(null);
      api
        .cancelCaptureSession(summary.id)
        .then(() => clearReceipt(owner, summary.id))
        .catch((caught: unknown) => {
          setBatchActionError(
            messageFor(caught, "That item was not removed. The server may still be working on it."),
          );
        })
        .finally(() => {
          api
            .getCaptureBatch(batch.id)
            .then((fresh) => dispatch({ type: "BatchRefreshed", batch: fresh }))
            .catch(() => undefined);
        });
    },
    [api, owner, stage],
  );

  /** Clears a stuck item out of the queue, then opens the camera for another
   *  go, the same two steps `retrySession` takes from inside the item. */
  const photographAgain = useCallback(
    (summary: RecognitionSessionSummaryView): void => {
      if (stage.kind !== "BatchOverview") return;
      const { batch } = stage;
      setBatchActionError(null);
      api
        .cancelCaptureSession(summary.id)
        .catch((caught: unknown) => {
          setBatchActionError(messageFor(caught, "The failed item could not be removed."));
        })
        .finally(() => {
          api
            .getCaptureBatch(batch.id)
            .then((fresh) => dispatch({ type: "BatchRefreshed", batch: fresh }))
            .catch(() => undefined);
          setScanning(true);
        });
    },
    [api, stage],
  );

  const resumeSession = useCallback(
    (summary: RecognitionSessionSummaryView): void => {
      if (stage.kind !== "BatchOverview") return;
      const { batch } = stage;
      setBatchActionError(null);
      saveCaptureProgress({ batchId: batch.id, sessionId: summary.id });
      api
        .getCaptureSession(summary.id)
        .then((session) => {
          dispatch({
            type: "SessionResumed",
            batch,
            session,
            receipt: loadReceipt(owner, session.id),
          });
        })
        .catch((caught: unknown) => {
          setBatchActionError(messageFor(caught, "That item could not be resumed."));
        });
    },
    [api, owner, stage],
  );

  /** The batch the sheet's photographs would join. Every stage that offers
   *  "photograph another item" knows one. */
  const currentBatch = "batch" in stage ? stage.batch : null;

  const clearManualPhotos = (): void => {
    revokePreviews(manualPreview.current);
    manualPreview.current = [];
    setManualPhotos([]);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Strict Mode reconnects effects before the next microtask.
      queueMicrotask(() => {
        if (mounted.current) return;
        revokePreviews(manualPreview.current);
        revokePreviews(offerPreview.current);
        revokePreviews(photosRef.current);
        revokePreviews(pendingHandoff.current?.photos ?? []);
        pendingHandoff.current = null;
        if (shelfEntryRef.current?.kind === "Photo") revokePreviews(shelfEntryRef.current.photos);
        shelfEntryRef.current = null;
      });
    };
  }, []);

  const startManual = (
    batch: StockCaptureBatchView,
    selection: ReceiptSelection,
    photos: readonly CapturedPhoto[],
  ): void => {
    const previous = stage.kind === "BatchOverview" ? stage.batch : batch;
    const draft = {
      quantity: "",
      locationId: defaultLocationId,
      acknowledgedDuplicatePartNumber: false,
    };
    const clientSessionId = manualStart.keyFor({ batchId: batch.id, selection });
    setScanning(false);
    setStartingManual(true);
    setBatchActionError(null);
    void api
      .startCaptureSession({
        batchId: batch.id,
        clientSessionId,
        manual: true,
        photoCount: 0,
        localCodes: [],
      })
      .then(async ({ session }) => {
        saveCaptureProgress({ batchId: batch.id, sessionId: session.id });
        saveReceipt(owner, session.id, session.expiresAt, { selection, draft });
        const current = await api.getCaptureSession(session.id);
        if (!mounted.current) {
          revokePreviews(photos);
          return;
        }
        if (offerPreview.current !== photos) revokePreviews(offerPreview.current);
        offerPreview.current = [];
        setPhotoOffer(null);
        clearManualPhotos();
        manualPreview.current = photos;
        setManualPhotos(photos);
        manualStart.reset();
        dispatch({ type: "BatchReady", batch: previous });
        dispatch({
          type: "SessionResumed",
          batch: previous,
          session: current,
          receipt: { selection, draft },
        });
      })
      .catch((caught: unknown) => {
        if (offerPreview.current !== photos) revokePreviews(photos);
        setBatchActionError(
          messageFor(caught, "The receipt draft could not be opened. Try again."),
        );
      })
      .finally(() => setStartingManual(false));
  };

  const manualSelection = (
    offer?: Pick<CaptureHandoff, "name" | "partNumber"> & { photos?: readonly CapturedPhoto[] },
  ): ReceiptSelection => ({
    kind: "NewItem",
    candidateId: null,
    reference: null,
    name: offer?.name ?? "",
    unit: "",
    barcode: offer?.photos?.flatMap((photo) => photo.localCodes)[0]?.value ?? null,
    partNumber: offer?.partNumber ?? null,
  });

  const existingSelection = (
    item: Pick<ItemDetailView, "id" | "name" | "reference" | "unit" | "onHand">,
  ): ReceiptSelection => ({
    kind: "ExistingItem",
    candidateId: null,
    itemId: item.id,
    label: item.name,
    reference: item.reference,
    unit: item.unit,
    onHand: item.onHand,
  });

  const changeShelf = (locationId: string): void => {
    if (currentBatch === null) return;
    saveShelf(owner, currentBatch.id, locationId);
    setShelfId(locationId);
    setChoosingShelf(false);
    if (locationId !== "") setScanning(true);
  };

  const openShelfEntry = (entry: PendingShelfEntry): void => {
    shelfEntryRef.current = entry;
    setShelfEntry(entry);
  };

  const closeShelfEntry = (): void => {
    if (shelfEntryRef.current?.kind === "Photo") revokePreviews(shelfEntryRef.current.photos);
    shelfEntryRef.current = null;
    setShelfEntry(null);
  };

  const savedKnownCount = (
    itemId: string,
    locationId: string,
  ):
    | { readonly session: RecognitionSessionSummaryView; readonly receipt: SavedReceipt }
    | undefined =>
    currentBatch?.sessions.flatMap((session) => {
      if (session.status !== "ReviewReady" || session.photoCount !== 0) return [];
      const receipt = loadReceipt(owner, session.id);
      if (
        receipt?.selection.kind !== "ExistingItem" ||
        receipt.selection.itemId !== itemId ||
        receipt.draft.openingCount !== true ||
        receipt.draft.locationId !== locationId
      )
        return [];
      return [{ session, receipt }];
    })[0];

  const saveShelfEntry = (quantity: string, scanNext: boolean): void => {
    if (currentBatch === null || shelfEntry === null || !isShelfQuantity(quantity)) return;
    const entry = shelfEntry;
    const batch = currentBatch;
    const draft: ReceiptDraft = {
      openingCount: true,
      quantity,
      locationId: entry.locationId,
      acknowledgedDuplicatePartNumber: false,
    };
    setBatchActionError(null);
    if (entry.kind === "Photo") {
      shelfEntryRef.current = null;
      setShelfEntry(null);
      startItem(batch, entry.photos, { draft, scanNext });
      return;
    }

    const existing = savedKnownCount(entry.item.id, entry.locationId);
    if (existing !== undefined) {
      saveReceipt(owner, existing.session.id, existing.session.expiresAt, {
        selection: existing.receipt.selection,
        draft,
      });
      closeShelfEntry();
      if (scanNext) setScanning(true);
      return;
    }

    const selection = existingSelection(entry.item);
    const clientSessionId = manualStart.keyFor({
      batchId: batch.id,
      itemId: entry.item.id,
      shelf: entry.locationId,
    });
    setStartingManual(true);
    void api
      .startCaptureSession({
        batchId: batch.id,
        clientSessionId,
        manual: true,
        photoCount: 0,
        localCodes: [],
      })
      .then(({ session }) => {
        saveReceipt(owner, session.id, session.expiresAt, { selection, draft });
        manualStart.reset();
        closeShelfEntry();
        const row = { ...session, thumbnailUrl: null, bestGuess: null, problem: null };
        dispatch({
          type: "BatchRefreshed",
          batch: {
            ...batch,
            sessions: [row, ...batch.sessions.filter(({ id }) => id !== session.id)],
          },
        });
        if (scanNext) setScanning(true);
      })
      .catch((caught: unknown) => {
        setBatchActionError(messageFor(caught, "The count could not be saved. Try again."));
      })
      .finally(() => setStartingManual(false));
  };

  const countFor = (sessionId: string): ShelfCounts[number] | undefined => {
    const receipt = loadReceipt(owner, sessionId);
    const draft =
      receipt?.draft.openingCount === true ? receipt.draft : loadOpeningCount(owner, sessionId);
    if (draft === undefined) return undefined;
    const location = locationList.find(({ id }) => id === draft.locationId);
    return {
      id: sessionId,
      name: location?.path || location?.name || "Saved location",
      quantity: draft.quantity,
      unit: receipt?.selection.unit ?? "",
      ready: receipt?.selection.kind === "ExistingItem" && isShelfQuantity(draft.quantity),
    };
  };

  const shelfCounts = (currentBatch?.sessions ?? []).flatMap((session) => {
    if (
      shelf === undefined ||
      session.status === "Committed" ||
      session.status === "Cancelled" ||
      session.status === "Expired"
    )
      return [];
    const receipt = loadReceipt(owner, session.id);
    const draft =
      receipt?.draft.openingCount === true ? receipt.draft : loadOpeningCount(owner, session.id);
    const count = countFor(session.id);
    if (draft?.locationId !== shelf.id || count === undefined) return [];
    const item = receipt?.selection;
    return [
      {
        ...count,
        name:
          item?.kind === "ExistingItem"
            ? item.label
            : item?.name || session.bestGuess?.name || "Unidentified item",
        ready: count.ready && session.status === "ReviewReady" && session.photoCount === 0,
      },
    ];
  });

  const bookShelf = async (): Promise<void> => {
    if (stage.kind !== "BatchOverview" || bookingShelf) return;
    const batch = stage.batch;
    setBookingShelf(true);
    setBatchActionError(null);
    setBatchNotice(null);
    let booked = 0;
    const failed: string[] = [];
    let latest = batch;
    for (const count of shelfCounts.filter(({ ready }) => ready)) {
      const receipt = loadReceipt(owner, count.id);
      if (receipt === undefined) {
        failed.push(count.name);
        continue;
      }
      try {
        const result = await api.commitCaptureEntry(batch.id, {
          clientEntryId: count.id,
          ...receiptCommand(count.id, receipt.selection, receipt.draft),
        });
        latest = result.batch;
        clearReceipt(owner, count.id);
        booked += 1;
      } catch (caught) {
        failed.push(`${count.name}: ${messageFor(caught, "could not be booked in")}`);
      }
    }
    // Refresh also after an ambiguous connection failure, so a successful commit
    // with a lost response does not remain presented as unbooked.
    await api
      .getCaptureBatch(batch.id)
      .then((batch) => {
        latest = batch;
      })
      .catch(() => undefined);
    dispatch({ type: "BatchRefreshed", batch: latest });
    if (booked > 0) setBatchNotice(`${booked} ${booked === 1 ? "item" : "items"} booked in.`);
    if (failed.length > 0) setBatchActionError(failed.join(" · "));
    setBookingShelf(false);
  };

  const retrySend = useCallback((): void => {
    if (stage.kind !== "SendingPhotos") return;
    const { batch, photos } = stage;
    dispatch({ type: "SessionSubmitting" });
    sendPhotos(batch, photos);
  }, [sendPhotos, stage]);

  const discardPhotos = useCallback((): void => {
    if (stage.kind !== "SendingPhotos") return;
    revokePreviews(stage.photos);
    photosRef.current = [];
    openingUpload.current = null;
    sessionKeys.reset();
    dispatch({ type: "ReturnToBatch", batch: stage.batch });
  }, [sessionKeys, stage]);

  const cancelSession = useCallback((): void => {
    if (
      stage.kind !== "AwaitingRecognition" &&
      stage.kind !== "ReviewingCandidates" &&
      stage.kind !== "SessionUnavailable"
    ) {
      return;
    }
    const { batch, session } = stage;
    saveCaptureProgress({ batchId: batch.id, sessionId: null });
    sessionKeys.reset();
    api
      .cancelCaptureSession(session.id)
      .then(() => clearReceipt(owner, session.id))
      .catch((caught: unknown) => {
        /* The screen returns to the batch either way — but if the server did
         * not accept the cancellation, its photographs are still queued. */
        setBatchActionError(
          messageFor(
            caught,
            "That item was closed here, but the server may still be working on it.",
          ),
        );
      })
      .finally(() => {
        dispatch({ type: "SessionCancelled", batch });
      });
  }, [api, owner, sessionKeys, stage]);

  const abandonSession = useCallback((): void => {
    if (stage.kind !== "SessionUnavailable") return;
    sessionKeys.reset();
    saveCaptureProgress({ batchId: stage.batch.id, sessionId: null });
    dispatch({ type: "ReturnToBatch", batch: stage.batch });
  }, [sessionKeys, stage]);

  /** Clears the failed item out of the queue, then opens the sheet so the
   *  person can photograph it again. */
  const retrySession = useCallback((): void => {
    if (stage.kind !== "SessionUnavailable") return;
    const { batch, session } = stage;
    photosRef.current = [];
    sessionKeys.reset();
    saveCaptureProgress({ batchId: batch.id, sessionId: null });
    api
      .cancelCaptureSession(session.id)
      .catch((caught: unknown) => {
        setBatchActionError(messageFor(caught, "The failed item could not be removed."));
      })
      .finally(() => {
        dispatch({ type: "ReturnToBatch", batch });
        setScanning(true);
      });
  }, [api, sessionKeys, stage]);

  const checkNow = useCallback((): void => {
    setCheckNonce((nonce) => nonce + 1);
  }, []);

  const returnToQueue = useCallback((): void => {
    if (
      stage.kind !== "AwaitingRecognition" &&
      stage.kind !== "ReviewingCandidates" &&
      stage.kind !== "EnteringReceipt"
    )
      return;
    const { batch } = stage;
    sessionKeys.reset();
    saveCaptureProgress({ batchId: batch.id, sessionId: null });
    dispatch({ type: "ReturnToBatch", batch });
    api
      .getCaptureBatch(batch.id)
      .then((freshBatch) => dispatch({ type: "BatchRefreshed", batch: freshBatch }))
      .catch((caught: unknown) => {
        setBatchActionError(messageFor(caught, "The recognition queue could not be refreshed."));
      });
  }, [api, sessionKeys, stage]);

  // Save every field change before a route transition can unmount this workspace.
  const savedReview =
    stage.kind === "EnteringReceipt" ? selectionForReviewSuggestion(stage.session) : null;
  const withSuggestedFields =
    stage.kind === "EnteringReceipt" &&
    stage.selection.kind === "NewItem" &&
    savedReview?.kind === "NewItem"
      ? {
          ...stage.selection,
          name: stage.selection.name.trim() === "" ? savedReview.name : stage.selection.name,
          unit: stage.selection.unit.trim() === "" ? savedReview.unit : stage.selection.unit,
          barcode: stage.selection.barcode ?? savedReview.barcode,
          partNumber: stage.selection.partNumber ?? savedReview.partNumber,
        }
      : null;
  const canFillSuggestedFields =
    withSuggestedFields !== null &&
    stage.kind === "EnteringReceipt" &&
    stage.selection.kind === "NewItem" &&
    (withSuggestedFields.name !== stage.selection.name ||
      withSuggestedFields.unit !== stage.selection.unit ||
      withSuggestedFields.barcode !== stage.selection.barcode ||
      withSuggestedFields.partNumber !== stage.selection.partNumber);

  const persistReceipt = (selection: ReceiptSelection, draft: ReceiptDraft): void => {
    if (stage.kind !== "EnteringReceipt") return;
    saveReceipt(owner, stage.session.id, stage.session.expiresAt, { selection, draft });
    if (draft.openingCount === true && stage.session.photoCount > 0) {
      saveOpeningCount(owner, stage.session.id, stage.session.expiresAt, draft);
    }
  };

  useEffect(() => {
    if (stage.kind === "EnteringReceipt") {
      saveReceipt(owner, stage.session.id, stage.session.expiresAt, {
        selection: stage.selection,
        draft: stage.draft,
      });
    }
  }, [owner, stage]);

  const toggleDetails = useCallback((): void => {
    dispatch({ type: "ToggleAnalysisDetails" });
  }, []);

  const commit = useCallback((): void => {
    if (stage.kind !== "EnteringReceipt") return;
    const { batch, session, selection, draft } = stage;
    dispatch({ type: "CommitSubmitting" });

    const command = receiptCommand(session.id, selection, draft);

    const request: CommitCaptureEntryRequest = {
      clientEntryId: entryKeys.keyFor(command),
      ...command,
    };

    api
      .commitCaptureEntry(batch.id, request)
      .then((result) => {
        clearReceipt(owner, session.id);
        setAssistantSuggestion(null);
        /* Not cleared: the batch is still open and still worth returning to.
         * Clearing it here meant a refresh straight after adding an item
         * silently abandoned the batch that item went into. */
        saveCaptureProgress({ batchId: result.batch.id, sessionId: null });
        entryKeys.reset();
        sessionKeys.reset();
        dispatch({ type: "CommitSucceeded", result });
      })
      .catch((caught: unknown) => {
        const partNumberError =
          caught instanceof ApiError ? caught.fieldError("partNumber") : undefined;
        dispatch({
          type: "CommitFailed",
          message: partNumberError ?? messageFor(caught, "That could not be added to stock."),
          duplicatePartNumberConflict: partNumberError !== undefined,
        });
      });
  }, [api, entryKeys, owner, sessionKeys, stage]);

  return (
    <Box>
      {(stage.kind !== "BatchOverview" || photoOffer !== null) && (
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          spacing={1}
          sx={{ mb: 2 }}
        >
          <Typography component="h1" variant="h2">
            Intake
          </Typography>
          <Button component={RouterLink} to="/inventory" startIcon={<ArrowBackRounded />}>
            Inventory
          </Button>
        </Stack>
      )}

      {stage.kind === "StartingBatch" && <LoadingRows rows={6} label="Opening the queue" />}

      {stage.kind === "BatchFailed" && (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => void openFreshQueue(null)}>
              Try again
            </Button>
          }
        >
          {stage.message}
        </Alert>
      )}

      {batchActionError !== null && stage.kind !== "BatchOverview" && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {batchActionError}
        </Alert>
      )}

      {returnChat !== null && (
        <Button
          component={RouterLink}
          to={`/assistant?chat=${encodeURIComponent(returnChat)}`}
          sx={{ mb: 2 }}
        >
          Back to conversation
        </Button>
      )}

      {stage.kind === "BatchOverview" && photoOffer !== null && (
        <ReceiptPhotoHandoff
          offer={photoOffer}
          busy={startingManual}
          error={batchActionError}
          onIdentify={() => {
            const { name, partNumber } = photoOffer;
            nextSuggestion.current = {
              ...(name === undefined ? {} : { name }),
              ...(partNumber === undefined ? {} : { partNumber }),
            };
            setPhotoOffer(null);
            offerPreview.current = [];
            startItem(stage.batch, photoOffer.photos);
          }}
          onManual={() => startManual(stage.batch, manualSelection(photoOffer), photoOffer.photos)}
          onExistingItem={() => {
            if (photoOffer.item !== undefined)
              startManual(stage.batch, existingSelection(photoOffer.item), photoOffer.photos);
          }}
          onDiscard={() => {
            revokePreviews(offerPreview.current);
            offerPreview.current = [];
            setPhotoOffer(null);
          }}
        />
      )}

      {stage.kind === "BatchOverview" && photoOffer === null && (
        <ReviewQueue
          batch={stage.batch}
          locations={locationList}
          defaultLocationId={defaultLocationId}
          notice={batchNotice}
          error={batchActionError}
          onDefaultLocationChange={(locationId) => {
            rememberReceiptStore(owner, stage.batch.id, locationId);
            setDefaultLocationId(locationId);
          }}
          onDismissNotice={() => setBatchNotice(null)}
          onScan={() => setScanning(true)}
          onManual={() => startManual(stage.batch, manualSelection(), [])}
          startingManual={startingManual}
          counting={shelf !== undefined}
          countFor={countFor}
          onChooseShelf={() => setChoosingShelf(true)}
          scanDisabled={bookingShelf}
          shelfSummary={
            shelf === undefined ? null : (
              <ShelfSummary
                shelf={shelfName}
                counts={shelfCounts}
                busy={bookingShelf}
                onChange={() => setChoosingShelf(true)}
                onFinish={() => changeShelf("")}
                onConfirm={() => void bookShelf()}
              />
            )
          }
          draftName={(session) => {
            const saved = loadReceipt(owner, session.id);
            if (saved === undefined) return undefined;
            return saved.selection.kind === "ExistingItem"
              ? saved.selection.label
              : saved.selection.name;
          }}
          onOpenSession={resumeSession}
          onPhotographAgain={photographAgain}
          onRemoveSession={removeSession}
        />
      )}

      {stage.kind === "SendingPhotos" && (
        <SendingPhotos
          photos={stage.photos}
          submitting={stage.submitting}
          error={stage.error}
          onRetry={retrySend}
          onDiscard={discardPhotos}
        />
      )}

      {stage.kind === "Uploading" && (
        <Stack spacing={2} alignItems="center" sx={{ py: 4 }}>
          <LinearProgress
            variant={stage.totalCount > 0 ? "determinate" : "indeterminate"}
            value={stage.totalCount > 0 ? (stage.uploadedCount / stage.totalCount) * 100 : 0}
            sx={{ width: "100%", maxWidth: 360 }}
          />
          <Typography role="status" aria-live="polite">
            Sending photos — {stage.uploadedCount} of {stage.totalCount}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Keep this page open until they have all been sent.
          </Typography>
        </Stack>
      )}

      {stage.kind === "AwaitingRecognition" && (
        <RecognitionProgress
          status={stage.session.status}
          checkFailures={stage.checkFailures}
          onCheckNow={checkNow}
          onQueueAnother={() => setScanning(true)}
          onBackToQueue={returnToQueue}
          onCancel={cancelSession}
        />
      )}

      {stage.kind === "ReviewingCandidates" && (
        <Stack spacing={2}>
          {assistantSuggestion?.sessionId === stage.session.id && (
            <Alert
              severity="info"
              action={
                <Button
                  color="inherit"
                  onClick={() =>
                    dispatch({
                      type: "CandidateSelected",
                      selection: manualSelection(assistantSuggestion.offer),
                      locationId: defaultLocationId,
                      openingDraft: loadOpeningCount(owner, stage.session.id),
                    })
                  }
                >
                  Use Assistant suggestion
                </Button>
              }
            >
              Suggested by Assistant: {assistantSuggestion.offer.name ?? "Item"}
              {assistantSuggestion.offer.partNumber !== undefined &&
                ` · ${assistantSuggestion.offer.partNumber}`}
            </Alert>
          )}
          <CandidateReview
            session={stage.session}
            showDetails={stage.showDetails}
            onToggleDetails={toggleDetails}
            onSelect={(selection) =>
              dispatch({
                type: "CandidateSelected",
                selection,
                locationId: defaultLocationId,
                openingDraft: loadOpeningCount(owner, stage.session.id),
              })
            }
            onManualEntry={() =>
              dispatch({
                type: "ManualEntryStarted",
                locationId: defaultLocationId,
                openingDraft: loadOpeningCount(owner, stage.session.id),
              })
            }
            onReviewLater={returnToQueue}
            onCancel={cancelSession}
          />
        </Stack>
      )}

      {stage.kind === "EnteringReceipt" && (
        <Stack spacing={2}>
          <ReceiptPhotoPreviews photos={manualPhotos} />
          {canFillSuggestedFields && (
            <Alert
              severity="info"
              action={
                <Button
                  color="inherit"
                  disabled={stage.submitting}
                  onClick={() => {
                    persistReceipt(withSuggestedFields, stage.draft);
                    dispatch({ type: "SelectionChanged", selection: withSuggestedFields });
                  }}
                >
                  Fill empty fields
                </Button>
              }
            >
              An AI suggestion is available for this receipt.
            </Alert>
          )}
          <ReceiptConfirmation
            selection={stage.selection}
            draft={stage.draft}
            locations={locationList}
            locationsFailed={locations.status === "error"}
            onReloadLocations={locations.reload}
            submitting={stage.submitting}
            error={stage.error}
            duplicatePartNumberConflict={stage.duplicatePartNumberConflict}
            onSelectionChange={(selection) => {
              persistReceipt(selection, stage.draft);
              dispatch({ type: "SelectionChanged", selection });
            }}
            onDraftChange={(draft) => {
              persistReceipt(stage.selection, { ...stage.draft, ...draft });
              dispatch({ type: "ReceiptDraftChanged", draft });
            }}
            onSubmit={commit}
            onBack={
              stage.session.photoCount === 0
                ? returnToQueue
                : () => dispatch({ type: "ReceiptBackToCandidates" })
            }
            backLabel={stage.session.photoCount === 0 ? "Back to receipts" : undefined}
          />
          <Stack direction="row" spacing={1}>
            <Button disabled={stage.submitting} onClick={returnToQueue}>
              Save draft and return
            </Button>
            <Button
              disabled={stage.submitting}
              color="inherit"
              onClick={() => {
                const { session } = stage;
                if (session.photoCount > 0) {
                  clearReceipt(owner, session.id, true);
                  clearManualPhotos();
                  dispatch({ type: "ReceiptBackToCandidates" });
                } else {
                  void api
                    .cancelCaptureSession(session.id)
                    .then(() => {
                      clearReceipt(owner, session.id);
                      clearManualPhotos();
                      returnToQueue();
                    })
                    .catch((caught: unknown) => {
                      setBatchActionError(messageFor(caught, "The draft could not be discarded."));
                    });
                }
              }}
            >
              {stage.draft.openingCount === true && stage.session.photoCount > 0
                ? "Discard edits"
                : "Discard draft"}
            </Button>
          </Stack>
        </Stack>
      )}

      {stage.kind === "SessionUnavailable" && (
        <SessionUnavailable
          session={stage.session}
          onRetry={retrySession}
          onCancel={cancelSession}
          onBackToBatch={abandonSession}
        />
      )}

      {stage.kind === "Committed" && (
        <CaptureSuccess
          result={stage.result}
          locationId={stage.locationId}
          receivedQuantity={stage.receivedQuantity}
          locations={locationList}
          onBackToBatch={() => dispatch({ type: "ReturnToBatch", batch: stage.batch })}
          onAddAnother={() => {
            clearManualPhotos();
            dispatch({ type: "ReturnToBatch", batch: stage.batch });
            setScanning(true);
          }}
        />
      )}

      {/*
       * The same sheet the floating button opens anywhere else, wired to this
       * batch: photographs opted in to here join the delivery on screen rather
       * than starting a second one.
       */}
      {choosingShelf && (
        <ShelfPicker
          stores={locationList.filter(({ kind, isActive }) => kind === "Store" && isActive)}
          currentId={shelfId || defaultLocationId}
          onChoose={changeShelf}
          onClose={() => setChoosingShelf(false)}
        />
      )}
      {shelfEntry !== null && (
        <ShelfCountEntry
          shelf={shelfName}
          item={shelfEntry.kind === "Known" ? shelfEntry.item.name : "Unidentified item"}
          unit={shelfEntry.kind === "Known" ? shelfEntry.item.unit : ""}
          previousTotal={
            shelfEntry.kind === "Known"
              ? savedKnownCount(shelfEntry.item.id, shelfEntry.locationId)?.receipt.draft.quantity
              : undefined
          }
          initialQuantity={
            shelfEntry.kind === "Known"
              ? (savedKnownCount(shelfEntry.item.id, shelfEntry.locationId)?.receipt.draft
                  .quantity ?? "1")
              : ""
          }
          error={batchActionError}
          busy={startingManual}
          onSave={saveShelfEntry}
          onClose={closeShelfEntry}
        />
      )}
      {scanning && currentBatch !== null && (
        <ScanSheet
          open
          showQueue={false}
          countingShelf={shelf !== undefined && stage.kind === "BatchOverview"}
          onClose={() => setScanning(false)}
          onIdentifyPhotos={(photos) => {
            nextSuggestion.current = null;
            if (shelf !== undefined && stage.kind === "BatchOverview") {
              setBatchActionError(null);
              openShelfEntry({ kind: "Photo", photos, locationId: shelf.id });
            } else {
              startItem(currentBatch, photos);
            }
          }}
          onReceiveMatch={(item) => {
            if (!item.isActive) {
              setBatchActionError("This item is archived. Choose an active item to receive stock.");
              return;
            }
            if (shelf !== undefined && stage.kind === "BatchOverview") {
              if (
                item.balances.some(
                  ({ locationId, quantity }) => locationId === shelf.id && Number(quantity) > 0,
                )
              ) {
                setBatchActionError(
                  `${item.name} already has stock here. Open the item and choose Correct count.`,
                );
                return;
              }
              setBatchActionError(null);
              openShelfEntry({ kind: "Known", item, locationId: shelf.id });
            } else {
              startManual(currentBatch, existingSelection(item), []);
            }
          }}
          {...(shelf !== undefined && stage.kind === "BatchOverview"
            ? {}
            : {
                onManualPhotos: (photos: readonly CapturedPhoto[]) =>
                  startManual(currentBatch, manualSelection({ photos }), photos),
              })}
          {...(barcodeProvider === undefined ? {} : { barcodeProvider })}
        />
      )}
    </Box>
  );
}

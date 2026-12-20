import PendingActionsRounded from "@mui/icons-material/PendingActionsRounded";
import {
  Alert,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { CAPTURE_MAX_PHOTOS, type ItemDetailView } from "@stockcontrol/contracts";
import { BrowserMultiFormatReader, type IScannerControls } from "@zxing/browser";
import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactElement,
} from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";

import { ApiError } from "../../api/ApiClient";
import { useApi, useResource } from "../../api/ApiContext";
import { useAuth } from "../../auth/AuthContext";
import { useCapability } from "../../auth/useCapability";
import { offerPhotosToCapture } from "../stock-capture/handoff";
import { createBarcodeProvider, type BarcodeProvider } from "./barcode/provider";
import { BookOutPanel, rememberRecentItem } from "./BookOutPanel";
import { CodeEntry } from "./CodeEntry";
import { createFrameGrabber, FrameCaptureError, type FrameGrabber } from "./frame-grabber";
import {
  firstLocalCode,
  isAcceptedSource,
  nextOrdinals,
  revokePreviews,
  type CapturedPhoto,
} from "./photo-tray";
import { initialScanState, isListening, scanReducer, type ScanSource } from "./scan-reducer";
import { UnidentifiedPanel } from "./UnidentifiedPanel";
import { Viewfinder } from "./Viewfinder";

type CameraState = "starting" | "scanning" | "unavailable";

const FLASH_MS = 2_500;
/** How long a code that was just handled is ignored. Long enough to move the
 *  phone away from the label, short enough that a second box counts. */
const REREAD_AFTER_MS = 2_500;

/**
 * What the sheet does instead of leaving when it is the Goods in camera.
 *
 * A delivery is many items, and closing the camera after each one would put a
 * button press between every pair of them. So the sheet stays open, hands each
 * result on, and says in a line what it just did.
 */
export interface ReceivingHandlers {
  readonly onMatch: (item: ItemDetailView) => void;
  /** A photograph that matched nothing, with whatever code it held. */
  readonly onPhotos: (photos: readonly CapturedPhoto[]) => void;
  /** A typed code that matched nothing and has no photograph. */
  readonly onCode: (code: string) => void;
}

export interface ScanSheetProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** Present on the Goods in page, and only there. */
  readonly receiving?: ReceivingHandlers;
  /** Override the real decoder and shutter in tests, which have neither a
   *  camera nor a canvas. */
  readonly barcodeProvider?: BarcodeProvider;
  readonly frameGrabber?: FrameGrabber;
}

/**
 * The scan button opens a camera.
 *
 * That sentence is the whole design. Point it at a label; if a QR or barcode
 * comes off it and the catalogue knows the code, the sheet leaves for that
 * item's page and there is nothing else to read or dismiss. Press the shutter
 * and the same question is asked of the photo. Only when neither works does a
 * screen appear at all, and what it asks is whether this is something new.
 *
 * Everything up to that question happens on the device: the stream never
 * leaves it, and a photo is decoded here. Saying yes to the question is the
 * only path by which an image is sent anywhere, and it is offered only to the
 * roles the server would accept.
 */
export function ScanSheet({
  open,
  onClose,
  receiving,
  barcodeProvider,
  frameGrabber,
}: ScanSheetProps): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));
  const { features, user } = useAuth();
  const userId = user?.id;
  const canManageStock = useCapability("manageStock");
  const canIssue = useCapability("issue");
  const canAddItem = features.stockCapture && canManageStock;

  const provider = useRef(barcodeProvider ?? createBarcodeProvider()).current;
  const grabber = useRef(frameGrabber ?? createFrameGrabber()).current;
  const [state, dispatch] = useReducer(scanReducer, initialScanState);
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const [cameraState, setCameraState] = useState<CameraState>("starting");
  const [typing, setTyping] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [shutterBusy, setShutterBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  /*
   * The camera decodes many times a second. Without these, a label sitting in
   * frame would re-run the same lookup on every frame.
   */
  const listeningRef = useRef(true);
  const handledCodeRef = useRef<string | null>(null);
  const lookupInFlightRef = useRef(false);
  /** The photos this sheet is responsible for revoking. Emptied the moment
   *  they are handed on, which is when their previews stop being ours. */
  const photosRef = useRef<readonly CapturedPhoto[]>([]);

  const listening = isListening(state);

  useEffect(() => {
    listeningRef.current = listening;
  }, [listening]);

  useEffect(() => {
    photosRef.current = state.photos;
  }, [state.photos]);

  const loadOpenBatch = useCallback(
    (signal: AbortSignal) =>
      canAddItem && receiving === undefined
        ? api.getOpenCaptureBatch(signal)
        : Promise.resolve(null),
    [api, canAddItem, receiving],
  );
  const openBatch = useResource(loadOpenBatch);
  const waitingToReview = (openBatch.data?.sessions ?? []).filter(
    (session) => session.status === "ReviewReady",
  ).length;

  const stopCamera = useCallback((): void => {
    controlsRef.current?.stop();
    controlsRef.current = null;
  }, []);
  const controlsRef = useRef<IScannerControls | null>(null);

  const finish = useCallback((): void => {
    stopCamera();
    revokePreviews(photosRef.current);
    photosRef.current = [];
    handledCodeRef.current = null;
    setManualCode("");
    setTyping(false);
    setProblem(null);
    dispatch({ type: "StartOver" });
    onClose();
  }, [onClose, stopCamera]);

  const reframe = useCallback((keepPhotos: boolean): void => {
    if (!keepPhotos) {
      revokePreviews(photosRef.current);
      handledCodeRef.current = null;
    }
    setProblem(null);
    dispatch({ type: "Reframed", keepPhotos });
  }, []);

  /** Says what the camera just did, for a few seconds, over the picture. */
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (flash === null) return undefined;
    const timer = window.setTimeout(() => setFlash(null), FLASH_MS);
    return (): void => window.clearTimeout(timer);
  }, [flash]);

  /**
   * Back to the picture for the next item, without closing. The code that was
   * just handled stays ignored for a moment, because a label held in frame is
   * decoded many times a second; after that it counts again, so scanning the
   * same box twice is two of them.
   */
  const keepGoing = useCallback((message: string, code: string, discard: boolean): void => {
    /* Photographs handed to the list are the list's now. Only a shot that was
     * read for its barcode and then not needed is ours to let go of. */
    if (discard) revokePreviews(photosRef.current);
    photosRef.current = [];
    dispatch({ type: "StartOver" });
    setFlash(message);
    handledCodeRef.current = code;
    window.setTimeout(() => {
      if (handledCodeRef.current === code) handledCodeRef.current = null;
    }, REREAD_AFTER_MS);
  }, []);

  /**
   * Turns whatever was read into the item it refers to. Our own labels encode
   * the item's URL, so a decoded same-origin link is followed rather than
   * looked up; anything else is treated as a code, which is what makes a
   * supplier barcode on the packaging work as well as our own label.
   *
   * The ordinary sheet leaves for the item's page. The Goods in camera hands
   * the item to the list and carries on.
   */
  const resolve = useCallback(
    async (
      raw: string,
      source: ScanSource,
      shots: readonly CapturedPhoto[] = [],
    ): Promise<void> => {
      const code = raw.trim();
      if (code.length === 0 || lookupInFlightRef.current) return;

      handledCodeRef.current = code;
      lookupInFlightRef.current = true;
      dispatch({ type: "LookupStarted", code });

      const matched = (item: ItemDetailView): void => {
        if (receiving === undefined) {
          if (canIssue) {
            rememberRecentItem(userId, item);
            dispatch({ type: "ItemFound", item });
            return;
          }
          void navigate(`/inventory/${item.id}`);
          finish();
          return;
        }
        receiving.onMatch(item);
        keepGoing(`Added ${item.name}`, code, true);
      };

      try {
        if (/^https?:\/\//iu.test(code)) {
          const url = new URL(code);

          if (url.origin === window.location.origin) {
            const itemId = /^\/inventory\/([^/]+)$/u.exec(url.pathname)?.[1];
            if ((receiving !== undefined || canIssue) && itemId !== undefined) {
              matched(await api.getItem(itemId));
              return;
            }
            void navigate(`${url.pathname}${url.search}`);
            finish();
            return;
          }
        }

        matched(await api.lookupItem(code));
      } catch (error: unknown) {
        /*
         * Only a "no such item" answer means the code is unknown. A timeout, a
         * lost signal or a server fault says nothing about the code, and
         * treating it as unknown offered to catalogue an item that already
         * exists (and, in Goods in, filed the code as a brand-new line).
         */
        if (!(error instanceof ApiError && error.status === 404)) {
          if (receiving === undefined) {
            dispatch({ type: "LookupUnavailable", code, source });
          } else {
            dispatch({ type: "StartOver" });
            handledCodeRef.current = null;
            setFlash("Could not reach StockControl. Check your signal and scan that again.");
          }
          return;
        }
        /* The Goods in camera does not stop to say the code is unknown: it
         * keeps what it was shown. */
        if (receiving === undefined) {
          dispatch({ type: "LookupFailed", code, source });
        } else if (shots.length > 0) {
          photosRef.current = [];
          receiving.onPhotos(shots);
          keepGoing("Photo added", code, false);
        } else {
          receiving.onCode(code);
          keepGoing(`Added code ${code}`, code, false);
        }
      } finally {
        lookupInFlightRef.current = false;
      }
    },
    [api, canIssue, finish, keepGoing, navigate, receiving, userId],
  );

  /*
   * Read through a ref, never as a dependency. `resolve` closes over
   * `onClose`, which callers write inline, so listing it below would tear the
   * camera down and start it again on every render of whatever opened the
   * sheet — and the capture page re-renders every few seconds while polling.
   */
  const resolveRef = useRef(resolve);
  const receivingRef = useRef(receiving);
  const keepGoingRef = useRef(keepGoing);
  useEffect(() => {
    resolveRef.current = resolve;
    receivingRef.current = receiving;
    keepGoingRef.current = keepGoing;
  }, [keepGoing, receiving, resolve]);

  useEffect(() => {
    if (!open || videoElement === null) {
      return undefined;
    }

    let cancelled = false;

    /* Started through a resolved promise so that a decoder which refuses to
     * construct at all fails the same way a missing camera does — with the
     * code box still working, and a handheld scanner typing into it. */
    void Promise.resolve()
      .then(() =>
        new BrowserMultiFormatReader().decodeFromConstraints(
          {
            video: {
              // Prefer a rear-facing camera on phones, but do not require one:
              // laptops normally only expose a user-facing webcam. The
              // resolution is what the shutter captures as well as what the
              // live decoder reads, so it is asked for generously.
              facingMode: { ideal: "environment" },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
          },
          videoElement,
          (result) => {
            if (result === undefined || !listeningRef.current) return;
            const text = result.getText();
            if (text === handledCodeRef.current) return;
            void resolveRef.current(text, "camera");
          },
        ),
      )
      .then((controls) => {
        if (cancelled) {
          controls.stop();
          return;
        }

        controlsRef.current = controls;
        setCameraState("scanning");
      })
      .catch(() => {
        if (cancelled) return;
        setCameraState("unavailable");
        /* Without a camera the code box is the only way in, so it is not left
         * behind an icon somebody has to find. */
        setTyping(true);
      });

    return () => {
      cancelled = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [open, videoElement]);

  useEffect(
    () => (): void => {
      revokePreviews(photosRef.current);
    },
    [],
  );

  /** Takes files from the shutter or the library, freezes the picture, then
   *  reads them here on the device. */
  const acceptFiles = useCallback(
    (files: readonly File[]): void => {
      const existing = photosRef.current;
      const usable = files.filter((file) => isAcceptedSource(file.type));
      const accepted = usable.slice(0, CAPTURE_MAX_PHOTOS - existing.length);

      if (accepted.length < files.length) {
        dispatch({
          type: "FilesRejected",
          notice:
            usable.length < files.length
              ? "Some of those were not photos, so they were left out."
              : `You can add at most ${String(CAPTURE_MAX_PHOTOS)} photos.`,
        });
      }
      if (accepted.length === 0) return;

      const ordinals = nextOrdinals(
        existing.map((photo) => photo.ordinal),
        accepted.length,
      );
      const taken = accepted.map((file, index) => ({
        ordinal: ordinals[index] ?? index + 1,
        file,
        previewUrl: URL.createObjectURL(file),
        sourceType: file.type,
        localCodes: [],
      }));

      /* Dispatched before the decode: the picture must freeze the instant the
       * shutter is pressed, not a second later when the reader finishes. */
      dispatch({ type: "ShotsTaken", photos: taken });

      void Promise.all(
        taken.map(async (photo) => ({
          ordinal: photo.ordinal,
          localCodes: await provider
            .decode(photo.file)
            .then((decoded) =>
              decoded.map((code) => ({
                value: code.value,
                symbology: code.symbology,
                imageOrdinal: photo.ordinal,
                readerVersion: provider.readerVersion,
              })),
            )
            .catch(() => []),
        })),
      ).then((codes) => {
        dispatch({ type: "CodesRead", codes });

        /* The shots as the list should receive them, carrying what was read:
         * state holds the same facts, but not in time for this call. */
        const byOrdinal = new Map(codes.map((entry) => [entry.ordinal, entry.localCodes]));
        const read = taken.map((photo) => ({
          ...photo,
          localCodes: byOrdinal.get(photo.ordinal) ?? [],
        }));

        const found = codes.flatMap((entry) => entry.localCodes)[0];
        if (found !== undefined) {
          void resolveRef.current(found.value, "photo", read);
          return;
        }

        if (receivingRef.current !== undefined) {
          photosRef.current = [];
          receivingRef.current.onPhotos(read);
          keepGoingRef.current("Photo added", "", false);
          return;
        }

        /* Only once every shot on the sheet has been read: an earlier one may
         * already have produced the answer. */
        if (firstLocalCode(existing) === undefined) {
          dispatch({ type: "NoCodeFound" });
        }
      });
    },
    [provider],
  );

  const takeShot = useCallback((): void => {
    if (videoElement === null) return;
    setShutterBusy(true);
    setProblem(null);

    void grabber
      .grab(videoElement)
      .then((file) => {
        acceptFiles([file]);
      })
      .catch((caught: unknown) => {
        setProblem(
          caught instanceof FrameCaptureError ? caught.message : "That photo could not be taken.",
        );
      })
      .finally(() => {
        setShutterBusy(false);
      });
  }, [acceptFiles, grabber, videoElement]);

  const handleFiles = useCallback(
    (event: ChangeEvent<HTMLInputElement>): void => {
      const files = [...(event.target.files ?? [])];
      event.target.value = "";
      if (files.length > 0) acceptFiles(files);
    },
    [acceptFiles],
  );

  const discardPhoto = useCallback((ordinal: number): void => {
    const photo = photosRef.current.find((entry) => entry.ordinal === ordinal);
    if (photo !== undefined) URL.revokeObjectURL(photo.previewUrl);
    dispatch({ type: "PhotoDiscarded", ordinal });
  }, []);

  /** Moves the photographs to the Goods in list. They stay on this device:
   *  sending them is a separate press there. */
  const addAsNewItem = useCallback((): void => {
    const photos = photosRef.current;
    if (photos.length === 0) return;

    /* Ownership moves with them, before anything downstream can unmount this
     * sheet: whatever runs next must not find them still on our books. */
    photosRef.current = [];
    offerPhotosToCapture(photos);
    void navigate("/stock-capture");
    finish();
  }, [finish, navigate]);

  /** Back to the camera for the next item. The label just handled stays ignored
   *  for a moment, for the reason `keepGoing` gives. */
  const scanNext = useCallback((): void => {
    setManualCode("");
    setTyping(false);
    dispatch({ type: "StartOver" });
    window.setTimeout(() => {
      handledCodeRef.current = null;
    }, REREAD_AFTER_MS);
  }, []);

  const openFoundItem = useCallback(
    (itemId: string): void => {
      void navigate(`/inventory/${itemId}`);
      finish();
    },
    [finish, navigate],
  );

  const pickRecent = useCallback(
    (itemId: string): void => {
      void api
        .getItem(itemId)
        .then((item) => {
          rememberRecentItem(userId, item);
          dispatch({ type: "ItemFound", item });
        })
        .catch(() => {
          setProblem("That item could not be loaded. Try scanning it again.");
          dispatch({ type: "StartOver" });
        });
    },
    [api, userId],
  );

  const handleManualSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void resolve(manualCode, "typed");
  };

  const { stage } = state;

  const reading = stage.kind === "Reading" || stage.kind === "Looking";
  const frozenPreviewUrl =
    stage.kind !== "Framing" && state.photos.length > 0
      ? (state.photos[state.photos.length - 1]?.previewUrl ?? null)
      : null;

  /** The code box, raised over the picture when somebody asks for it. */
  const typedCodePanel = (
    <Stack component="form" onSubmit={handleManualSubmit} direction="row" spacing={1}>
      <TextField
        label="Item code or barcode"
        value={manualCode}
        onChange={(event) => setManualCode(event.target.value)}
        placeholder="ITM-0001 or a barcode"
        autoComplete="off"
        autoFocus
        fullWidth
        size="small"
      />
      <Button
        type="submit"
        variant="contained"
        disabled={manualCode.trim().length === 0 || reading}
      >
        Find
      </Button>
    </Stack>
  );

  const question =
    stage.kind === "LookupUnavailable" ? (
      <Stack spacing={1.5} sx={{ p: 2 }}>
        <Alert severity="warning">
          StockControl could not be reached, so it could not check that code. This does not mean the
          item is missing. Check your signal and try again.
        </Alert>
        <Stack direction="row" spacing={1}>
          <Button
            variant="contained"
            onClick={() => {
              const { code: unchecked, source } = stage;
              void resolve(unchecked, source);
            }}
          >
            Try again
          </Button>
          <Button onClick={() => reframe(false)}>Back to the camera</Button>
        </Stack>
      </Stack>
    ) : stage.kind === "Unidentified" ? (
      <UnidentifiedPanel
        code={stage.code}
        photos={state.photos}
        onDiscardPhoto={discardPhoto}
        canAddItem={canAddItem}
        addPhoto={
          cameraState === "unavailable"
            ? { kind: "file", onChange: handleFiles }
            : { kind: "camera", onClick: () => reframe(true) }
        }
        onAddItem={addAsNewItem}
        onRetake={() => reframe(false)}
      />
    ) : null;

  const found =
    stage.kind === "Found" ? (
      <BookOutPanel
        key={stage.item.id}
        item={stage.item}
        onOpenItem={() => openFoundItem(stage.item.id)}
        onScanNext={scanNext}
        onPickRecent={pickRecent}
      />
    ) : null;

  /*
   * Two presentations of one flow. A device with a camera gets the camera; a
   * device without gets an ordinary dialog built round the code box, because
   * the alternative — the viewfinder with its picture switched off — is a
   * black rectangle with a dead shutter on it.
   */
  const noCamera = cameraState === "unavailable";

  return (
    <Dialog
      open={open}
      onClose={finish}
      fullScreen={fullScreen && !noCamera}
      fullWidth
      maxWidth="xs"
      aria-label="Scan an item"
      slotProps={{
        paper: {
          sx: noCamera
            ? {}
            : {
                bgcolor: "#000000",
                overflow: "hidden",
                ...(fullScreen ? {} : { height: "min(78vh, 640px)" }),
              },
        },
      }}
    >
      {noCamera ? (
        <CodeEntry
          code={manualCode}
          busy={reading}
          onCodeChange={setManualCode}
          onSubmit={handleManualSubmit}
          onFilesChosen={handleFiles}
          onClose={finish}
        >
          {flash !== null && (
            <Alert severity="success" role="status">
              {flash}
            </Alert>
          )}
          {state.notice !== null && <Alert severity="warning">{state.notice}</Alert>}
          {question}
          {found}
        </CodeEntry>
      ) : (
        <Viewfinder
          videoRef={setVideoElement}
          frozenPreviewUrl={frozenPreviewUrl}
          starting={cameraState === "starting"}
          busy={shutterBusy}
          canShoot={cameraState === "scanning" && state.photos.length < CAPTURE_MAX_PHOTOS}
          onClose={finish}
          onShutter={takeShot}
          onTypeCode={() => setTyping((current) => !current)}
          onFilesChosen={handleFiles}
          {...(question === null && found === null && !typing
            ? {}
            : { panel: question ?? found ?? typedCodePanel })}
        >
          {flash !== null && (
            <Chip
              role="status"
              color="success"
              label={flash}
              sx={{ position: "absolute", top: 68, left: "50%", transform: "translateX(-50%)" }}
            />
          )}

          {waitingToReview > 0 && stage.kind === "Framing" && flash === null && (
            <Chip
              component={RouterLink}
              to="/stock-capture"
              clickable
              onClick={finish}
              icon={<PendingActionsRounded />}
              label={
                waitingToReview === 1
                  ? "1 item ready to add"
                  : `${String(waitingToReview)} items ready to add`
              }
              sx={{ position: "absolute", top: 68, left: "50%", transform: "translateX(-50%)" }}
            />
          )}

          {state.photos.length > 0 && stage.kind === "Framing" && (
            <Chip
              size="small"
              label={
                state.photos.length === 1
                  ? "1 photo held"
                  : `${String(state.photos.length)} photos held`
              }
              sx={{
                position: "absolute",
                bottom: 100,
                left: "50%",
                transform: "translateX(-50%)",
                bgcolor: "rgba(0,0,0,0.55)",
                color: "#FFFFFF",
              }}
            />
          )}

          {reading && (
            <Stack
              spacing={1.5}
              alignItems="center"
              sx={{
                position: "absolute",
                inset: 0,
                placeContent: "center",
                bgcolor: "rgba(0,0,0,0.45)",
              }}
            >
              <CircularProgress sx={{ color: "#FFFFFF" }} />
              <Typography role="status" aria-live="polite" sx={{ color: "#FFFFFF" }}>
                {stage.kind === "Looking" ? `Looking up ${stage.code}…` : "Reading the photo…"}
              </Typography>
            </Stack>
          )}

          {(problem !== null || state.notice !== null) && stage.kind === "Framing" && (
            <Alert
              severity="warning"
              sx={{ position: "absolute", left: 12, right: 12, bottom: 100 }}
              onClose={() => setProblem(null)}
            >
              {problem ?? state.notice}
            </Alert>
          )}
        </Viewfinder>
      )}
    </Dialog>
  );
}

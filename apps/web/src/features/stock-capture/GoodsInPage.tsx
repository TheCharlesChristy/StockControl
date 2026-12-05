import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import AddRounded from "@mui/icons-material/AddRounded";
import { Alert, Box, Button, Stack, useMediaQuery, useTheme } from "@mui/material";
import type {
  LocationView,
  RecognitionQueueRowView,
  StockCaptureBatchView,
} from "@stockcontrol/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { ApiError } from "../../api/ApiClient";
import { useApi, useResource } from "../../api/ApiContext";
import { useAuth } from "../../auth/AuthContext";
import { ErrorState, LoadingRows, PageHeader } from "../../components/DataStates";
import type { BarcodeProvider } from "../scan/barcode/provider";
import {
  loadReceivingStore,
  loadUseAi,
  pruneQuantities,
  saveReceivingStore,
  saveUseAi,
} from "./capture-storage";
import { CompletedIntake } from "./CompletedIntake";
import { messageFor, type CaptureImagePipeline, defaultImagePipeline } from "./goods-in-pipeline";
import { takeCaptureHandoff, type CaptureHandoff } from "./handoff";
import { IntakePanel } from "./IntakePanel";
import { IntakeSidebar, IntakeSwitcher, type IntakeRow } from "./IntakeList";
import { historyStatusText, intakeName, type IntakeStatus } from "./intakes";
import { selectionName } from "./selection";

export interface GoodsInPageProps {
  /** Overrides the real decoder in tests, which have no canvas. */
  readonly barcodeProvider?: BarcodeProvider;
  readonly imagePipeline?: CaptureImagePipeline;
}

const newId = (): string => crypto.randomUUID();

/** What the person has not yet put into stock: anything the server still holds
 *  that is not finished with. The same test the panel uses to rebuild its lines. */
const isLive = (row: RecognitionQueueRowView): boolean =>
  row.status !== "Committed" && row.status !== "Cancelled";

interface Intake {
  readonly id: string;
  readonly open: boolean;
  readonly label: string | null;
  readonly defaultLocationId: string | null;
  readonly createdAt: string;
  readonly closedAt: string | null;
  readonly addedCount: number;
  /** What the server held when this page opened; only read by the panel, once. */
  readonly sessions: readonly RecognitionQueueRowView[];
}

type Load =
  | { readonly kind: "Loading" }
  | { readonly kind: "Failed"; readonly message: string }
  | { readonly kind: "Ready" };

const IDLE: IntakeStatus = { tone: "idle", text: "Nothing on it yet", needsYou: 0 };

const fromBatch = (batch: StockCaptureBatchView): Intake => ({
  id: batch.id,
  open: batch.status === "Open",
  label: batch.label,
  defaultLocationId: batch.defaultLocationId,
  createdAt: batch.createdAt,
  closedAt: batch.closedAt,
  addedCount: batch.committedEntryCount,
  sessions: batch.sessions,
});

/**
 * Goods in: everything that arrived, in one list, and a list of those lists.
 *
 * An intake is one delivery to one place. A person can have several going at
 * once: one is being read by the machine while they photograph the next, and
 * each says what it is waiting for. Every open intake stays mounted, just
 * hidden, so reading and adding carry on in the background while another is on
 * screen. Finished ones move to History by themselves.
 */
export function GoodsInPage({
  barcodeProvider,
  imagePipeline = defaultImagePipeline,
}: GoodsInPageProps = {}): ReactElement {
  const api = useApi();
  const owner = useAuth().user?.id ?? "";
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("md"));

  const [load, setLoad] = useState<Load>({ kind: "Loading" });
  const [intakes, setIntakes] = useState<readonly Intake[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<Readonly<Record<string, IntakeStatus>>>({});
  /* Which intake the photographs another screen handed over belong to: the one
   * that was in front when this opened. A panel reads it once, as it mounts, so
   * it must never be offered to one that mounts later. */
  const [handoff, setHandoff] = useState<{
    readonly intakeId: string;
    readonly offer: CaptureHandoff;
  } | null>(null);
  const [returnChat, setReturnChat] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [chosenUseAi, setChosenUseAi] = useState<boolean | undefined>(undefined);
  const useAi = useMemo(() => chosenUseAi ?? loadUseAi(owner), [chosenUseAi, owner]);
  const startedRef = useRef(false);

  const loadLocations = useCallback((signal: AbortSignal) => api.listLocations(signal), [api]);
  const locations = useResource(loadLocations);
  const stores: readonly LocationView[] = useMemo(
    () =>
      (locations.data?.locations ?? []).filter(
        ({ kind, isActive }) => kind === "Store" && isActive,
      ),
    [locations.data],
  );

  const loadAiStatus = useCallback((signal: AbortSignal) => api.aiStatus(signal), [api]);
  const aiStatus = useResource(loadAiStatus);

  /** The store an intake will receive into, worded as the panel words it. */
  const storeFor = useCallback(
    (defaultLocationId: string | null): string | null => {
      const wanted = defaultLocationId ?? loadReceivingStore(owner);
      const store =
        stores.find(({ id }) => id === wanted) ?? (stores.length === 1 ? stores[0] : undefined);
      return store === undefined ? null : store.path || store.name;
    },
    [owner, stores],
  );

  /** A remembered store that has since been archived is not a choice. */
  const rememberedStore = useCallback((): string | null => {
    const remembered = loadReceivingStore(owner);
    return stores.some(({ id }) => id === remembered) ? remembered : null;
  }, [owner, stores]);

  // ---- Opening: what is open, what is finished, and what to tidy --------------

  useEffect(() => {
    if (owner === "" || startedRef.current) return;
    startedRef.current = true;
    // Taken before anything awaits, so a second pass cannot add them twice.
    const offered = takeCaptureHandoff();
    pruneQuantities();

    const run = async (): Promise<void> => {
      try {
        const listed = await api.listCaptureIntakes();
        const batches = await Promise.all(
          listed.filter(({ status }) => status === "Open").map(({ id }) => api.getCaptureBatch(id)),
        );

        const kept: Intake[] = [];
        const spare: Intake[] = [];
        const finished: Intake[] = listed
          .filter(({ status }) => status === "Completed")
          .map((row) => ({
            id: row.id,
            open: false,
            label: row.label,
            defaultLocationId: row.defaultLocationId,
            createdAt: row.createdAt,
            closedAt: row.closedAt,
            addedCount: row.addedCount,
            sessions: [],
          }));

        for (const batch of batches) {
          const intake = fromBatch(batch);
          const live = batch.sessions.filter(isLive).length;
          if (live > 0) {
            kept.push(intake);
          } else if (batch.committedEntryCount > 0) {
            /* Everything on it went into stock but nobody closed it: a tab was
             * shut between the last line and the close. */
            try {
              const closed = await api.completeCaptureBatch(batch.id);
              finished.push({ ...fromBatch(closed), open: false });
            } catch {
              kept.push(intake);
            }
          } else if (batch.label !== null) {
            kept.push(intake);
          } else {
            spare.push(intake);
          }
        }

        /* Empty, unnamed intakes are only ever somebody opening the page. One is
         * enough to show; the rest stay as they are on the server, untouched,
         * because another device may be holding photographs for them. */
        const newestSpare = spare[0];
        if (kept.length === 0 && newestSpare !== undefined) kept.push(newestSpare);

        if (kept.length === 0) {
          const remembered = loadReceivingStore(owner);
          const started = await api.startCaptureBatch({
            clientBatchId: newId(),
            defaultLocationId: remembered === "" ? null : remembered,
          });
          kept.push(fromBatch(started));
        }

        kept.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
        finished.sort((left, right) =>
          (right.closedAt ?? right.createdAt).localeCompare(left.closedAt ?? left.createdAt),
        );

        setIntakes([...kept, ...finished]);
        setActiveId(kept[0]?.id ?? null);
        const first = kept[0];
        setHandoff(
          offered === null || first === undefined ? null : { intakeId: first.id, offer: offered },
        );
        setLoad({ kind: "Ready" });
      } catch (caught) {
        if (offered !== null) {
          for (const photo of offered.photos) URL.revokeObjectURL(photo.previewUrl);
        }
        setLoad({
          kind: "Failed",
          message: messageFor(caught, "Goods in could not be opened. Try again."),
        });
      }
    };

    void run();
  }, [api, owner]);

  // ---- What the panels tell us ---------------------------------------------------

  const onStatus = useCallback((id: string, status: IntakeStatus): void => {
    setStatuses((current) => ({ ...current, [id]: status }));
  }, []);

  const patch = useCallback((id: string, change: Partial<Intake>): void => {
    setIntakes((current) =>
      current.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)),
    );
  }, []);

  const onRename = useCallback(
    (id: string, label: string | null): void => {
      patch(id, { label });
      void api.updateCaptureBatch(id, { label }).catch((caught: unknown) => {
        setNotice(messageFor(caught, "That name could not be saved. Try again."));
      });
    },
    [api, patch],
  );

  const onStoreChange = useCallback(
    (id: string, storeId: string): void => {
      saveReceivingStore(owner, storeId);
      patch(id, { defaultLocationId: storeId });
      void api.updateCaptureBatch(id, { defaultLocationId: storeId }).catch(() => undefined);
    },
    [api, owner, patch],
  );

  const onFinished = useCallback(
    (id: string, addedCount: number): void => {
      patch(id, { open: false, addedCount, closedAt: new Date().toISOString() });
    },
    [patch],
  );

  const onUseAiChange = useCallback(
    (value: boolean): void => {
      setChosenUseAi(value);
      saveUseAi(owner, value);
    },
    [owner],
  );

  const onHandoffChat = useCallback((conversationId: string): void => {
    setReturnChat(conversationId);
  }, []);

  // ---- Starting another ----------------------------------------------------------

  const start = useCallback(
    async (label: string | null, storeId: string | null): Promise<void> => {
      try {
        const batch = await api.startCaptureBatch({
          clientBatchId: newId(),
          defaultLocationId: storeId,
          ...(label === null ? {} : { label }),
        });
        setIntakes((current) => [fromBatch(batch), ...current]);
        setActiveId(batch.id);
        setNotice(null);
      } catch (caught) {
        setNotice(messageFor(caught, "A new intake could not be started. Try again."));
      }
    },
    [api],
  );

  const startNew = useCallback((): void => {
    /* An empty page is already a new intake; opening a second would only add a
     * row to the list that says "Nothing on it yet". */
    const empty = intakes.find(
      (entry) =>
        entry.open &&
        entry.label === null &&
        (statuses[entry.id] === undefined || statuses[entry.id]?.tone === "idle"),
    );
    if (empty !== undefined) {
      setActiveId(empty.id);
      return;
    }
    void start(null, rememberedStore());
  }, [intakes, rememberedStore, start, statuses]);

  // ---- Rendering -----------------------------------------------------------------

  const rowFor = (entry: Intake): IntakeRow => {
    const where = storeFor(entry.defaultLocationId);
    const status = entry.open ? (statuses[entry.id] ?? IDLE) : null;
    return {
      id: entry.id,
      name: intakeName(entry.label, where, entry.createdAt),
      where: where ?? "No store chosen yet",
      status: status === null ? historyStatusText(entry.addedCount, entry.closedAt) : status.text,
      tone: status === null ? "done" : status.tone,
      needsYou: status === null ? 0 : status.needsYou,
    };
  };

  const openIntakes = intakes.filter((entry) => entry.open);
  const closedIntakes = intakes.filter((entry) => !entry.open);
  const rows = {
    active: openIntakes.map(rowFor),
    history: closedIntakes.map(rowFor),
  };
  const showList = intakes.length > 1;
  const selected = intakes.find((entry) => entry.id === activeId);

  // On a phone the bar is there even with one intake, so it is clear there is
  // a list of them and where to start another.
  const list =
    (showList || phone) && activeId !== null
      ? { ...rows, selectedId: activeId, onSelect: setActiveId, onNew: startNew }
      : null;

  const actions = (
    <Stack direction="row" spacing={1}>
      {returnChat !== null && (
        <Button
          component={RouterLink}
          to={`/assistant?chat=${encodeURIComponent(returnChat)}`}
          startIcon={<ArrowBackRounded />}
        >
          Back to the conversation
        </Button>
      )}
      {(phone || !showList) && load.kind === "Ready" && (
        <Button
          variant={phone ? "contained" : "outlined"}
          startIcon={<AddRounded />}
          onClick={startNew}
          sx={{ minHeight: { xs: 44, sm: undefined } }}
        >
          New intake
        </Button>
      )}
    </Stack>
  );

  return (
    <Box sx={{ pb: 4 }}>
      <PageHeader
        eyebrow="Stock"
        title="Goods in"
        description="Photograph or scan what has arrived. Anything StockControl already knows is filled in; you only deal with the rest."
        actions={actions}
      />

      {load.kind === "Loading" && <LoadingRows rows={3} label="Opening Goods in" />}
      {load.kind === "Failed" && (
        <ErrorState
          error={new ApiError(0, "capture.unavailable", load.message)}
          onRetry={() => window.location.reload()}
        />
      )}

      {load.kind === "Ready" && (
        <Box
          sx={{
            display: { md: list === null ? "block" : "grid" },
            gridTemplateColumns: { md: "300px minmax(0, 1fr)" },
            gap: 3,
            alignItems: "start",
          }}
        >
          {list !== null && (phone ? <IntakeSwitcher {...list} /> : <IntakeSidebar {...list} />)}

          <Box sx={{ minWidth: 0, mt: { xs: list === null ? 0 : 2, md: 0 } }}>
            {notice !== null && (
              <Alert severity="warning" onClose={() => setNotice(null)} sx={{ mb: 2 }}>
                {notice}
              </Alert>
            )}

            {openIntakes.map((entry) => (
              <IntakePanel
                key={entry.id}
                intake={entry}
                visible={entry.id === activeId}
                owner={owner}
                stores={stores}
                ai={aiStatus.data}
                useAi={useAi}
                onUseAiChange={onUseAiChange}
                handoff={handoff?.intakeId === entry.id ? handoff.offer : null}
                onHandoffChat={onHandoffChat}
                onStatus={onStatus}
                onRename={onRename}
                onStoreChange={onStoreChange}
                onFinished={onFinished}
                {...(barcodeProvider === undefined ? {} : { barcodeProvider })}
                imagePipeline={imagePipeline}
              />
            ))}

            {selected !== undefined && !selected.open && (
              <CompletedIntake
                key={selected.id}
                batchId={selected.id}
                name={intakeName(
                  selected.label,
                  storeFor(selected.defaultLocationId),
                  selected.createdAt,
                )}
                storeName={storeFor(selected.defaultLocationId)}
                onStartFrom={() => void start(selected.label, selected.defaultLocationId)}
              />
            )}
          </Box>
        </Box>
      )}
    </Box>
  );
}

export { selectionName };

import type { ReceiptDraft, SavedReceipt } from "./capture-reducer";

const STORAGE_KEY = "stockcontrol.capture.progress";

export interface CaptureProgress {
  readonly batchId: string;
  readonly sessionId: string | null;
}

interface StoredReceipt extends SavedReceipt {
  readonly expiresAt: string;
}

interface CaptureStorage {
  readonly openingCounts?:
    Readonly<Record<string, ReceiptDraft & { readonly expiresAt: string }>> | undefined;
  readonly shelves?:
    Readonly<Record<string, { readonly batchId: string; readonly locationId: string }>> | undefined;
  readonly progress?: CaptureProgress | undefined;
  readonly receipts?: Readonly<Record<string, StoredReceipt>> | undefined;
  readonly stores?:
    Readonly<Record<string, { readonly batchId: string; readonly locationId: string }>> | undefined;
}

function read(storage: Storage): CaptureStorage {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return {};
    const value: unknown = JSON.parse(raw);
    if (value === null || typeof value !== "object") return {};
    const data = value as CaptureStorage & Partial<CaptureProgress>;
    // Older clients wrote only the batch and session at the top level.
    if (typeof data.batchId === "string") {
      return {
        progress: {
          batchId: data.batchId,
          sessionId: typeof data.sessionId === "string" ? data.sessionId : null,
        },
      };
    }
    return data;
  } catch {
    return {};
  }
}

function write(data: CaptureStorage, storage: Storage): void {
  try {
    if (
      data.progress === undefined &&
      Object.keys(data.receipts ?? {}).length === 0 &&
      Object.keys(data.stores ?? {}).length === 0 &&
      Object.keys(data.openingCounts ?? {}).length === 0 &&
      Object.keys(data.shelves ?? {}).length === 0
    ) {
      storage.removeItem(STORAGE_KEY);
    } else {
      storage.setItem(STORAGE_KEY, JSON.stringify(data));
    }
  } catch {
    // An open receipt can still be completed if the browser declines storage.
  }
}

export const loadCaptureProgress = (
  storage: Storage = window.localStorage,
): CaptureProgress | null => read(storage).progress ?? null;

export const saveCaptureProgress = (
  progress: CaptureProgress,
  storage: Storage = window.localStorage,
): void => write({ ...read(storage), progress }, storage);

export const clearCaptureProgress = (storage: Storage = window.localStorage): void =>
  write({ ...read(storage), progress: undefined }, storage);

// Store only editable fields. Photo bytes and upload grants stay out of browser storage.
const receiptKey = (owner: string, id: string): string => `${owner}:${id}`;

export function loadReceipt(owner: string, id: string): SavedReceipt | undefined {
  const entry = read(window.localStorage).receipts?.[receiptKey(owner, id)];
  if (entry === undefined || !(Date.parse(entry.expiresAt) > Date.now())) return undefined;
  const { selection, draft } = entry;
  return { selection, draft };
}

export function saveReceipt(
  owner: string,
  id: string,
  expiresAt: string,
  receipt: SavedReceipt,
): void {
  const storage = window.localStorage;
  const data = read(storage);
  write(
    { ...data, receipts: { ...data.receipts, [receiptKey(owner, id)]: { ...receipt, expiresAt } } },
    storage,
  );
}

export function clearReceipt(owner: string, id: string, keepOpeningCount = false): void {
  const storage = window.localStorage;
  const data = read(storage);
  const receipts = { ...data.receipts };
  delete receipts[receiptKey(owner, id)];
  const openingCounts = { ...data.openingCounts };
  if (!keepOpeningCount) delete openingCounts[receiptKey(owner, id)];
  write({ ...data, receipts, openingCounts }, storage);
}

export function pruneReceipts(): void {
  const storage = window.localStorage;
  const data = read(storage);
  const receipts = Object.fromEntries(
    Object.entries(data.receipts ?? {}).filter(
      ([, entry]) => Date.parse(entry.expiresAt) > Date.now(),
    ),
  );
  const openingCounts = Object.fromEntries(
    Object.entries(data.openingCounts ?? {}).filter(
      ([, entry]) => Date.parse(entry.expiresAt) > Date.now(),
    ),
  );
  write({ ...data, receipts, openingCounts }, storage);
}

export function receiptStore(owner: string, batchId: string, fallback: string): string {
  const entry = read(window.localStorage).stores?.[owner];
  return entry?.batchId === batchId ? entry.locationId : fallback;
}

export function rememberReceiptStore(owner: string, batchId: string, locationId: string): void {
  const storage = window.localStorage;
  const data = read(storage);
  write({ ...data, stores: { ...data.stores, [owner]: { batchId, locationId } } }, storage);
}

export function loadOpeningCount(owner: string, sessionId: string): ReceiptDraft | undefined {
  const entry = read(window.localStorage).openingCounts?.[receiptKey(owner, sessionId)];
  if (entry === undefined || !(Date.parse(entry.expiresAt) > Date.now())) return undefined;
  const { quantity, locationId, acknowledgedDuplicatePartNumber } = entry;
  return { openingCount: true, quantity, locationId, acknowledgedDuplicatePartNumber };
}

export function saveOpeningCount(
  owner: string,
  sessionId: string,
  expiresAt: string,
  draft: ReceiptDraft,
): void {
  const storage = window.localStorage;
  const data = read(storage);
  write(
    {
      ...data,
      openingCounts: {
        ...data.openingCounts,
        [receiptKey(owner, sessionId)]: { ...draft, expiresAt },
      },
    },
    storage,
  );
}

export function loadShelf(owner: string, batchId: string): string {
  const entry = read(window.localStorage).shelves?.[owner];
  return entry?.batchId === batchId ? entry.locationId : "";
}

export function saveShelf(owner: string, batchId: string, locationId: string): void {
  const storage = window.localStorage;
  const data = read(storage);
  write({ ...data, shelves: { ...data.shelves, [owner]: { batchId, locationId } } }, storage);
}

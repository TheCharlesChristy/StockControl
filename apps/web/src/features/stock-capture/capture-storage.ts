const STORAGE_KEY = "stockcontrol.capture.progress";

/*
 * The only things Goods in keeps in this browser: which store you were
 * receiving into, whether you have chosen not to use AI, and the quantity typed
 * against an item that is still being read, so a reload does not lose the
 * number. All are references, a yes/no and words the person typed. Photographs and upload credentials never come near here.
 *
 * Earlier versions also kept batch ids and half-filled receipts under this key.
 * Writing back only the fields below is what clears them.
 */
interface CaptureStorage {
  readonly stores?: Readonly<Record<string, string>> | undefined;
  /** Owners who have switched AI off. Absent means on, so the default needs no write. */
  readonly aiOff?: Readonly<Record<string, true>> | undefined;
  readonly quantities?:
    Readonly<Record<string, { readonly quantity: string; readonly expiresAt: string }>> | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object";

function read(storage: Storage): CaptureStorage {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return {};
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return {};

    const stores: Record<string, string> = {};
    if (isRecord(value["stores"])) {
      for (const [owner, entry] of Object.entries(value["stores"])) {
        // The previous shape was { batchId, locationId }.
        if (typeof entry === "string") stores[owner] = entry;
        else if (isRecord(entry) && typeof entry["locationId"] === "string") {
          stores[owner] = entry["locationId"];
        }
      }
    }

    const quantities: Record<string, { quantity: string; expiresAt: string }> = {};
    if (isRecord(value["quantities"])) {
      for (const [key, entry] of Object.entries(value["quantities"])) {
        if (
          isRecord(entry) &&
          typeof entry["quantity"] === "string" &&
          typeof entry["expiresAt"] === "string"
        ) {
          quantities[key] = { quantity: entry["quantity"], expiresAt: entry["expiresAt"] };
        }
      }
    }

    const aiOff: Record<string, true> = {};
    if (isRecord(value["aiOff"])) {
      for (const [owner, off] of Object.entries(value["aiOff"])) {
        if (off === true) aiOff[owner] = true;
      }
    }

    return { stores, aiOff, quantities };
  } catch {
    return {};
  }
}

function write(data: CaptureStorage, storage: Storage): void {
  try {
    if (
      Object.keys(data.stores ?? {}).length === 0 &&
      Object.keys(data.aiOff ?? {}).length === 0 &&
      Object.keys(data.quantities ?? {}).length === 0
    ) {
      storage.removeItem(STORAGE_KEY);
    } else {
      storage.setItem(STORAGE_KEY, JSON.stringify(data));
    }
  } catch {
    // The list works without it; a reload just forgets the store and the numbers.
  }
}

export function loadReceivingStore(owner: string, storage: Storage = window.localStorage): string {
  return read(storage).stores?.[owner] ?? "";
}

export function saveReceivingStore(
  owner: string,
  locationId: string,
  storage: Storage = window.localStorage,
): void {
  write({ ...read(storage), stores: { ...read(storage).stores, [owner]: locationId } }, storage);
}

/** Whether this person wants photos read by AI. On unless they said otherwise. */
export function loadUseAi(owner: string, storage: Storage = window.localStorage): boolean {
  return read(storage).aiOff?.[owner] !== true;
}

export function saveUseAi(
  owner: string,
  useAi: boolean,
  storage: Storage = window.localStorage,
): void {
  const data = read(storage);
  const aiOff = { ...data.aiOff };
  if (useAi) delete aiOff[owner];
  else aiOff[owner] = true;
  write({ ...data, aiOff }, storage);
}

const quantityKey = (owner: string, sessionId: string): string => `${owner}:${sessionId}`;

export function loadQuantity(
  owner: string,
  sessionId: string,
  storage: Storage = window.localStorage,
): string | undefined {
  const entry = read(storage).quantities?.[quantityKey(owner, sessionId)];
  return entry !== undefined && Date.parse(entry.expiresAt) > Date.now()
    ? entry.quantity
    : undefined;
}

export function saveQuantity(
  owner: string,
  sessionId: string,
  expiresAt: string,
  quantity: string,
  storage: Storage = window.localStorage,
): void {
  const data = read(storage);
  write(
    {
      ...data,
      quantities: {
        ...data.quantities,
        [quantityKey(owner, sessionId)]: { quantity, expiresAt },
      },
    },
    storage,
  );
}

export function clearQuantity(
  owner: string,
  sessionId: string,
  storage: Storage = window.localStorage,
): void {
  const data = read(storage);
  const quantities = { ...data.quantities };
  delete quantities[quantityKey(owner, sessionId)];
  write({ ...data, quantities }, storage);
}

/** Drops numbers for sessions that have expired, which nothing else would. */
export function pruneQuantities(storage: Storage = window.localStorage): void {
  const data = read(storage);
  write(
    {
      ...data,
      quantities: Object.fromEntries(
        Object.entries(data.quantities ?? {}).filter(
          ([, entry]) => Date.parse(entry.expiresAt) > Date.now(),
        ),
      ),
    },
    storage,
  );
}

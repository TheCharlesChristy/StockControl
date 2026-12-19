/*
 * Everything the offline feature keeps on a phone goes through this one door,
 * so the cookie policy can name exactly one database and the storage guard can
 * prove nothing else reaches for browser storage. There are two implementations
 * of it: IndexedDB for the phone, and an in-memory one so the logic above can be
 * tested without a browser's database.
 */

export type QueuedKind = "book-out" | "put-back" | "finish" | "collect";

export interface QueuedCommand {
  /** Also the id the server uses to recognise a second send of the same command. */
  readonly id: string;
  readonly userId: string;
  readonly kind: QueuedKind;
  readonly path: string;
  /** What to send, without the retry id and time, which are added when it is sent. */
  readonly body: Readonly<Record<string, unknown>>;
  /** In the words the person would use, for the "waiting to send" list. */
  readonly summary: string;
  /** When the person did it, by this phone's clock. */
  readonly performedAt: string;
  readonly status: "waiting" | "needs-attention";
  /** Why the server refused it, in the server's own plain words. */
  readonly problem: string | null;
}

export interface CacheEntry {
  readonly key: string;
  readonly userId: string;
  readonly savedAt: string;
  readonly data: unknown;
}

export interface OfflineStorage {
  getSetting(key: string): Promise<unknown>;
  setSetting(key: string, value: unknown): Promise<void>;
  getCache(key: string): Promise<CacheEntry | undefined>;
  putCache(entry: CacheEntry): Promise<void>;
  /** Removes saved pages and lookups. Keeps what is waiting to be sent. */
  clearCache(): Promise<void>;
  listQueue(): Promise<readonly QueuedCommand[]>;
  putQueued(command: QueuedCommand): Promise<void>;
  deleteQueued(id: string): Promise<void>;
  /** Everything, including the settings. */
  wipe(): Promise<void>;
}

export function createMemoryStorage(): OfflineStorage {
  const settings = new Map<string, unknown>();
  const cache = new Map<string, CacheEntry>();
  const queue = new Map<string, QueuedCommand>();

  return {
    getSetting: (key) => Promise.resolve(settings.get(key)),
    setSetting: (key, value) => {
      settings.set(key, value);
      return Promise.resolve();
    },
    getCache: (key) => Promise.resolve(cache.get(key)),
    putCache: (entry) => {
      cache.set(entry.key, entry);
      return Promise.resolve();
    },
    clearCache: () => {
      cache.clear();
      return Promise.resolve();
    },
    listQueue: () =>
      Promise.resolve(
        [...queue.values()].sort((a, b) => a.performedAt.localeCompare(b.performedAt)),
      ),
    putQueued: (command) => {
      queue.set(command.id, command);
      return Promise.resolve();
    },
    deleteQueued: (id) => {
      queue.delete(id);
      return Promise.resolve();
    },
    wipe: () => {
      settings.clear();
      cache.clear();
      queue.clear();
      return Promise.resolve();
    },
  };
}

/** The one database the cookie policy names. */
export const OFFLINE_DATABASE = "stockcontrol-offline";
const DATABASE_VERSION = 1;
const SETTINGS = "settings";
const CACHE = "cache";
const QUEUE = "queue";

const request = <Value>(source: IDBRequest<Value>): Promise<Value> =>
  new Promise((resolve, reject) => {
    source.onsuccess = (): void => resolve(source.result);
    source.onerror = (): void => reject(source.error ?? new Error("Storage failed."));
  });

const finished = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = (): void => resolve();
    transaction.onerror = (): void => reject(transaction.error ?? new Error("Storage failed."));
    transaction.onabort = (): void => reject(transaction.error ?? new Error("Storage failed."));
  });

export function createIndexedDbStorage(): OfflineStorage {
  let opened: Promise<IDBDatabase> | undefined;

  const database = (): Promise<IDBDatabase> => {
    opened ??= new Promise((resolve, reject) => {
      const opening = indexedDB.open(OFFLINE_DATABASE, DATABASE_VERSION);

      opening.onupgradeneeded = (): void => {
        const created = opening.result;
        created.createObjectStore(SETTINGS);
        created.createObjectStore(CACHE, { keyPath: "key" });
        created.createObjectStore(QUEUE, { keyPath: "id" });
      };
      opening.onsuccess = (): void => resolve(opening.result);
      opening.onerror = (): void => reject(opening.error ?? new Error("Storage failed."));
    });

    return opened;
  };

  const store = async (
    name: string,
    mode: IDBTransactionMode,
  ): Promise<{ readonly store: IDBObjectStore; readonly done: Promise<void> }> => {
    const transaction = (await database()).transaction(name, mode);

    return { store: transaction.objectStore(name), done: finished(transaction) };
  };

  const clearStores = async (names: readonly string[]): Promise<void> => {
    const transaction = (await database()).transaction([...names], "readwrite");

    for (const name of names) transaction.objectStore(name).clear();
    await finished(transaction);
  };

  return {
    getSetting: async (key) => request<unknown>((await store(SETTINGS, "readonly")).store.get(key)),
    setSetting: async (key, value) => {
      const { store: settings, done } = await store(SETTINGS, "readwrite");
      settings.put(value, key);
      await done;
    },
    getCache: async (key) =>
      (await request((await store(CACHE, "readonly")).store.get(key))) as CacheEntry | undefined,
    putCache: async (entry) => {
      const { store: cache, done } = await store(CACHE, "readwrite");
      cache.put(entry);
      await done;
    },
    clearCache: () => clearStores([CACHE]),
    listQueue: async () => {
      const all = (await request(
        (await store(QUEUE, "readonly")).store.getAll(),
      )) as QueuedCommand[];

      return all.sort((a, b) => a.performedAt.localeCompare(b.performedAt));
    },
    putQueued: async (command) => {
      const { store: queue, done } = await store(QUEUE, "readwrite");
      queue.put(command);
      await done;
    },
    deleteQueued: async (id) => {
      const { store: queue, done } = await store(QUEUE, "readwrite");
      queue.delete(id);
      await done;
    },
    wipe: () => clearStores([SETTINGS, CACHE, QUEUE]),
  };
}

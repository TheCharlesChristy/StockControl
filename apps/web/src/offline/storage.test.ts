import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createIndexedDbStorage,
  createMemoryStorage,
  OFFLINE_DATABASE,
  type OfflineStorage,
  type QueuedCommand,
} from "./storage";

/**
 * Just enough of IndexedDB to run the phone's storage code in a test: stores
 * keyed in-line or by a given key, with the request and transaction callbacks
 * firing after the work is done, as the real one does.
 */
function fakeIndexedDb(): {
  readonly open: (name: string, version: number) => IDBOpenDBRequest;
  opened: string[];
} {
  const stores = new Map<
    string,
    { readonly keyPath: string | null; readonly rows: Map<unknown, unknown> }
  >();
  const opened: string[] = [];

  const request = <Value>(work: () => Value): IDBRequest<Value> => {
    const made = {} as {
      result: Value;
      error: null;
      onsuccess: (() => void) | null;
      onerror: (() => void) | null;
    };
    queueMicrotask(() => {
      made.result = work();
      made.onsuccess?.();
    });

    return made as unknown as IDBRequest<Value>;
  };

  const database = {
    createObjectStore: (name: string, options?: { keyPath?: string }) => {
      stores.set(name, { keyPath: options?.keyPath ?? null, rows: new Map() });
    },
    transaction: (names: string | string[]) => {
      const transaction = {
        oncomplete: null as (() => void) | null,
        onerror: null,
        onabort: null,
        error: null,
      } as unknown as IDBTransaction & {
        oncomplete: (() => void) | null;
      };
      setTimeout(() => transaction.oncomplete?.(), 0);

      return Object.assign(transaction, {
        objectStore: (name: string) => {
          const store = stores.get(name);
          if (store === undefined) throw new Error(`no store ${String(names)}`);
          const keyOf = (value: unknown, key?: unknown): unknown =>
            store.keyPath === null ? key : (value as Record<string, unknown>)[store.keyPath];

          return {
            get: (key: unknown) => request(() => store.rows.get(key)),
            getAll: () => request(() => [...store.rows.values()]),
            put: (value: unknown, key?: unknown) =>
              request(() => store.rows.set(keyOf(value, key), value)),
            delete: (key: unknown) => request(() => store.rows.delete(key)),
            clear: () => request(() => store.rows.clear()),
          };
        },
      });
    },
  };

  return {
    opened,
    open: (name) => {
      opened.push(name);
      const opening = {
        result: database,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      } as unknown as IDBOpenDBRequest & {
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
      };
      queueMicrotask(() => {
        opening.onupgradeneeded?.();
        opening.onsuccess?.();
      });

      return opening;
    },
  };
}

const command = (id: string, performedAt: string): QueuedCommand => ({
  id,
  userId: "engineer-1",
  kind: "book-out",
  path: "/jobs/j/book-out",
  body: {},
  summary: id,
  performedAt,
  status: "waiting",
  problem: null,
});

/** The same promises hold whichever way the phone keeps things. */
function behavesLikeStorage(make: () => OfflineStorage): void {
  it("keeps a setting, and has none until one is set", async () => {
    const storage = make();

    expect(await storage.getSetting("enabled")).toBeUndefined();
    await storage.setSetting("enabled", true);
    expect(await storage.getSetting("enabled")).toBe(true);
  });

  it("keeps saved pages until they are cleared, without touching what is waiting", async () => {
    const storage = make();
    await storage.putCache({
      key: "/api/v1/jobs",
      userId: "engineer-1",
      savedAt: "x",
      data: { jobs: [] },
    });
    await storage.putQueued(command("a", "2026-12-18T10:00:00.000Z"));

    expect(await storage.getCache("/api/v1/jobs")).toMatchObject({ data: { jobs: [] } });
    await storage.clearCache();

    expect(await storage.getCache("/api/v1/jobs")).toBeUndefined();
    expect(await storage.listQueue()).toHaveLength(1);
  });

  it("lists what is waiting in the order it was done, whatever order it was saved in", async () => {
    const storage = make();
    await storage.putQueued(command("later", "2026-12-18T11:00:00.000Z"));
    await storage.putQueued(command("earlier", "2026-12-18T10:00:00.000Z"));

    expect((await storage.listQueue()).map((entry) => entry.id)).toEqual(["earlier", "later"]);
  });

  it("changes an entry in place, and removes one", async () => {
    const storage = make();
    await storage.putQueued(command("a", "2026-12-18T10:00:00.000Z"));
    await storage.putQueued({
      ...command("a", "2026-12-18T10:00:00.000Z"),
      status: "needs-attention",
      problem: "Closed.",
    });

    expect(await storage.listQueue()).toEqual([
      expect.objectContaining({ status: "needs-attention" }),
    ]);
    await storage.deleteQueued("a");
    expect(await storage.listQueue()).toEqual([]);
  });

  it("wipes everything, settings included", async () => {
    const storage = make();
    await storage.setSetting("enabled", true);
    await storage.putCache({ key: "k", userId: "u", savedAt: "x", data: 1 });
    await storage.putQueued(command("a", "2026-12-18T10:00:00.000Z"));

    await storage.wipe();

    expect(await storage.getSetting("enabled")).toBeUndefined();
    expect(await storage.getCache("k")).toBeUndefined();
    expect(await storage.listQueue()).toEqual([]);
  });
}

describe("keeping things in memory, as the tests do", () => {
  behavesLikeStorage(createMemoryStorage);
});

describe("keeping things in the phone's own database", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const make = (): OfflineStorage => {
    vi.stubGlobal("indexedDB", fakeIndexedDb());

    return createIndexedDbStorage();
  };

  behavesLikeStorage(make);

  /* The cookie policy names this database; opening any other would make it untrue. */
  it("opens only the one database the cookie policy names, and only once", async () => {
    const fake = fakeIndexedDb();
    vi.stubGlobal("indexedDB", fake);
    const storage = createIndexedDbStorage();

    await storage.setSetting("a", 1);
    await storage.getSetting("a");

    expect(fake.opened).toEqual([OFFLINE_DATABASE]);
  });
});

import { describe, expect, it } from "vitest";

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

class FakeStorage implements Storage {
  private readonly values = new Map<string, string>();
  public get length(): number {
    return this.values.size;
  }
  public clear(): void {
    this.values.clear();
  }
  public getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  public key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }
  public removeItem(key: string): void {
    this.values.delete(key);
  }
  public setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

const KEY = "stockcontrol.capture.progress";
const later = (): string => new Date(Date.now() + 60_000).toISOString();
const earlier = (): string => new Date(Date.now() - 60_000).toISOString();

describe("Goods in browser storage", () => {
  it("remembers nothing until it is told something", () => {
    const storage = new FakeStorage();
    expect(loadReceivingStore("user-1", storage)).toBe("");
    expect(loadQuantity("user-1", "session-1", storage)).toBeUndefined();
  });

  it("uses AI unless the person said otherwise, and remembers it per person", () => {
    const storage = new FakeStorage();
    expect(loadUseAi("user-1", storage)).toBe(true);

    saveUseAi("user-1", false, storage);
    expect(loadUseAi("user-1", storage)).toBe(false);
    expect(loadUseAi("user-2", storage)).toBe(true);

    saveUseAi("user-1", true, storage);
    expect(loadUseAi("user-1", storage)).toBe(true);
    // Back to the default leaves nothing behind in the browser.
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("remembers the store per person, so a shared tablet does not borrow somebody else's", () => {
    const storage = new FakeStorage();
    saveReceivingStore("user-1", "store-a", storage);
    saveReceivingStore("user-2", "store-b", storage);
    expect(loadReceivingStore("user-1", storage)).toBe("store-a");
    expect(loadReceivingStore("user-2", storage)).toBe("store-b");
  });

  it("keeps a typed quantity until the session it belongs to expires", () => {
    const storage = new FakeStorage();
    saveQuantity("user-1", "live", later(), "4", storage);
    saveQuantity("user-1", "dead", earlier(), "9", storage);
    expect(loadQuantity("user-1", "live", storage)).toBe("4");
    expect(loadQuantity("user-1", "dead", storage)).toBeUndefined();
  });

  it("forgets a quantity once the item has been added", () => {
    const storage = new FakeStorage();
    saveQuantity("user-1", "session-1", later(), "2", storage);
    clearQuantity("user-1", "session-1", storage);
    expect(loadQuantity("user-1", "session-1", storage)).toBeUndefined();
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("prunes expired quantities and removes the key when nothing is left", () => {
    const storage = new FakeStorage();
    saveQuantity("user-1", "dead", earlier(), "9", storage);
    pruneQuantities(storage);
    expect(storage.getItem(KEY)).toBeNull();
  });

  /*
   * Earlier versions kept batch ids and half-filled receipts under this key.
   * They are personal working data in the browser and nothing reads them now,
   * so the first write after the upgrade must not carry them forward.
   */
  it("drops what earlier versions stored the first time it writes", () => {
    const storage = new FakeStorage();
    storage.setItem(
      KEY,
      JSON.stringify({
        progress: { batchId: "b", sessionId: "s" },
        receipts: { "u:s": { selection: {}, draft: {}, expiresAt: later() } },
        stores: { "user-1": { batchId: "b", locationId: "store-old" } },
      }),
    );

    expect(loadReceivingStore("user-1", storage)).toBe("store-old");
    saveReceivingStore("user-1", "store-new", storage);

    expect(JSON.parse(storage.getItem(KEY) ?? "{}")).toEqual({
      stores: { "user-1": "store-new" },
      aiOff: {},
      quantities: {},
    });
  });

  it("treats damaged storage as empty rather than failing the page", () => {
    const storage = new FakeStorage();
    storage.setItem(KEY, "{not json");
    expect(loadReceivingStore("user-1", storage)).toBe("");
    storage.setItem(KEY, "42");
    expect(loadQuantity("user-1", "s", storage)).toBeUndefined();
  });
});

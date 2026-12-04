import { describe, expect, it } from "vitest";

import type { CatalogueEntry } from "../../src/ai/ai-data";
import { sanitise } from "../../src/ai/ai-support";
import { matchLine } from "../../src/ai/delivery-note.service";
import { findLookAlikes } from "../../src/ai/item-tidy.service";
import { shortlist } from "../../src/ai/reorder.service";

const entry = (overrides: Partial<CatalogueEntry> & { readonly id: string }): CatalogueEntry => ({
  reference: overrides.id.toUpperCase(),
  name: "Item",
  unit: "each",
  partNumber: null,
  barcode: null,
  lowStockThreshold: null,
  onHand: 0,
  available: 0,
  ...overrides,
});

describe("text sent to the provider", () => {
  it("is bounded, flattened and stripped of control characters", () => {
    expect(sanitise("  a\u0000b\n\n  c\t", 100)).toBe("a b c");
    expect(sanitise("abcdef", 3)).toBe("abc");
  });
});

describe("matching a delivery note line to the catalogue", () => {
  const catalogue = [
    entry({ id: "a", name: "Copper elbow 22mm", partNumber: "EL-22" }),
    entry({ id: "b", name: "Copper elbow 15mm", partNumber: "EL-15" }),
    entry({ id: "c", name: "Isolating valve 15mm", barcode: "5012345678900" }),
  ];

  it("trusts a part number, ignoring case and punctuation", () => {
    expect(matchLine({ description: "whatever", partNumber: "el 22" }, catalogue)?.id).toBe("a");
  });

  it("matches on the barcode printed as the code", () => {
    expect(matchLine({ description: "x", partNumber: "5012345678900" }, catalogue)?.id).toBe("c");
  });

  it("matches a clearly closest name when there is no code", () => {
    expect(matchLine({ description: "Copper Elbow 22mm", partNumber: null }, catalogue)?.id).toBe(
      "a",
    );
  });

  // A wrong match that is accepted without a second look puts stock on the
  // wrong shelf, where a missing one just asks the person to choose.
  it("stays silent when two items are about equally close", () => {
    expect(matchLine({ description: "Copper elbow", partNumber: null }, catalogue)).toBeNull();
  });

  it("stays silent when nothing is close", () => {
    expect(
      matchLine({ description: "Radiator bleed key", partNumber: null }, catalogue),
    ).toBeNull();
  });

  it("does not trust a code that two items share", () => {
    const twins = [
      entry({ id: "x", name: "Alpha", partNumber: "SAME-1" }),
      entry({ id: "y", name: "Beta", partNumber: "SAME-1" }),
    ];
    expect(matchLine({ description: "Gamma", partNumber: "SAME-1" }, twins)).toBeNull();
  });

  it("ignores a code too short to mean anything", () => {
    expect(matchLine({ description: "Radiator key", partNumber: "A" }, catalogue)).toBeNull();
  });
});

describe("shortlisting what to reorder", () => {
  const usage = new Map([
    ["fast", 180],
    ["slow", 9],
    ["flat", 90],
  ]);

  it("includes items below their threshold, and items that will run out within a month", () => {
    const list = shortlist(
      [
        entry({ id: "low", lowStockThreshold: 10, available: 4 }),
        entry({ id: "fast", available: 20 }),
        entry({ id: "slow", available: 100 }),
        entry({ id: "untracked", available: 0 }),
      ],
      usage,
    );

    expect(list.map((candidate) => candidate.entry.id)).toEqual(["low", "fast"]);
  });

  it("puts items below their threshold first, then the shortest cover", () => {
    const list = shortlist(
      [
        entry({ id: "fast", available: 20 }),
        entry({ id: "flat", available: 5 }),
        entry({ id: "low", lowStockThreshold: 10, available: 4 }),
      ],
      usage,
    );

    expect(list.map((candidate) => candidate.entry.id)).toEqual(["low", "flat", "fast"]);
  });

  it("treats a negative available as no cover rather than a negative one", () => {
    const [candidate] = shortlist([entry({ id: "fast", available: -5 })], usage);
    expect(candidate?.coverDays).toBe(0);
  });

  it("returns nothing for a stockroom with nothing running short", () => {
    expect(shortlist([entry({ id: "slow", available: 100 })], usage)).toEqual([]);
  });
});

describe("finding look-alike items", () => {
  const names = (groups: readonly (readonly CatalogueEntry[])[]): string[][] =>
    groups.map((group) => group.map((item) => item.id).sort());

  it("groups items that share a part number or barcode", () => {
    const groups = findLookAlikes([
      entry({ id: "a", name: "Alpha", partNumber: "PN-1001" }),
      entry({ id: "b", name: "Completely different", partNumber: "pn 1001" }),
      entry({ id: "c", name: "Gamma", barcode: "123456789" }),
      entry({ id: "d", name: "Delta", barcode: "123456789" }),
    ]);
    expect(names(groups)).toEqual(
      expect.arrayContaining([
        ["a", "b"],
        ["c", "d"],
      ]),
    );
  });

  it("groups items whose names are very alike", () => {
    const groups = findLookAlikes([
      entry({ id: "a", name: "Copper elbow 22mm" }),
      entry({ id: "b", name: "copper elbow 22 mm" }),
      entry({ id: "c", name: "Isolating valve 15mm" }),
    ]);
    expect(names(groups)).toEqual([["a", "b"]]);
  });

  it("does not group items that merely share a size", () => {
    expect(
      findLookAlikes([
        entry({ id: "a", name: "Copper elbow 22mm" }),
        entry({ id: "b", name: "Isolating valve 22mm" }),
      ]),
    ).toEqual([]);
  });

  it("ignores codes too short to identify anything", () => {
    expect(
      findLookAlikes([
        entry({ id: "a", name: "Alpha", partNumber: "1" }),
        entry({ id: "b", name: "Beta", partNumber: "1" }),
      ]),
    ).toEqual([]);
  });
});

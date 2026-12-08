import { describe, expect, it } from "vitest";

import { planItemImport } from "../../src/inventory/item-import";

const locations = [
  { id: "store-1", code: "MS-01", name: "Main store" },
  { id: "van-1", code: "SH-01", name: "Shed" },
  { id: "dup-a", code: "A-01", name: "Shelf" },
  { id: "dup-b", code: "B-01", name: "Shelf" },
];
const nothingExisting = { codes: new Set<string>(), bareNames: new Set<string>() };
const header = "Name,Unit,Part number,Barcode,Low stock level,Location,Opening quantity\n";

function plan(rows: string, existing = nothingExisting): ReturnType<typeof planItemImport> {
  return planItemImport(header + rows, locations, existing);
}

describe("planItemImport", () => {
  it("reads an item with an opening quantity at a location by name or by code", () => {
    const result = plan("Elbow,ea,CE-15,,10,Main store,120\nTee,,CT-1,,,sh-01,4\n");

    expect(result.preview.ready).toBe(2);
    expect(result.preview.withOpeningQuantity).toBe(2);
    expect(result.items[0]).toMatchObject({
      name: "Elbow",
      lowStockThreshold: "10.000",
      locationId: "store-1",
      openingQuantity: "120.000",
    });
    expect(result.items[1]).toMatchObject({ unit: "ea", locationId: "van-1" });
  });

  it("refuses a file with no Name column rather than guessing which column is the name", () => {
    const result = planItemImport("Part,Qty\nCE-15,1", locations, nothingExisting);

    expect(result.preview.fileProblem).toMatch(/Name/u);
    expect(result.items).toEqual([]);
  });

  it("explains each row it cannot use in plain English", () => {
    const result = plan(
      [
        ",ea,P1,,,,",
        "Flux,ea,P2,,,Main store,x",
        "Filter,ea,P3,,,Cellar,6",
        "Washer,ea,P4,,,,6",
        "Hose,ea,P5,,,Shelf,6",
        "Pipe,ea,P6,,lots,,",
        "Cap,ea,P7,,,Main store,-2",
      ].join("\n"),
    );

    expect(result.preview.rows.map((row) => row.reason)).toEqual([
      "Enter an item name",
      "Quantity is not a number",
      "No such location",
      "Add a location for the opening quantity",
      "More than one location has that name. Use its code",
      "Low stock level is not a number",
      "Quantity is not a number",
    ]);
    expect(result.items).toEqual([]);
  });

  it("skips a part that appears twice in the file and points at the first one", () => {
    const result = plan(
      "Elbow,ea,ce-15,,,,\nElbow again,ea,CE-15,,,,\nTee,ea,,5012345,,,\nTee2,ea,,5012345,,,",
    );

    expect(result.preview.rows.map((row) => row.reason)).toEqual([
      null,
      "Already in the file (row 2)",
      null,
      "Already in the file (row 4)",
    ]);
    expect(result.preview.skipped).toBe(2);
  });

  it("skips a part already in the catalogue instead of overwriting it", () => {
    const result = plan("Elbow,ea,CE-15,,,,\nNew,ea,NEW-1,,,,", {
      codes: new Set(["CE-15"]),
      bareNames: new Set(),
    });

    expect(result.preview.rows[0]).toMatchObject({
      outcome: "Skipped",
      reason: "Already in your catalogue",
    });
    expect(result.items.map((item) => item.name)).toEqual(["New"]);
  });

  it("uses the name to spot a repeat only when a row has no part number or barcode", () => {
    const result = plan("Gloves,pair,,,,,\ngloves,pair,,,,,\nGloves,pair,G-2,,,,", {
      codes: new Set(),
      bareNames: new Set(),
    });

    expect(result.preview.rows.map((row) => row.outcome)).toEqual(["Ready", "Skipped", "Ready"]);
  });

  it("accepts a comma decimal in a quantity, as a phone keypad types it", () => {
    const result = plan('Cable,m,C-1,,,Main store,"1,5"');

    expect(result.items[0]?.openingQuantity).toBe("1.500");
  });

  it("treats a zero opening quantity as no opening quantity", () => {
    const result = plan("Cable,m,C-1,,,,0");

    expect(result.preview.ready).toBe(1);
    expect(result.items[0]?.openingQuantity).toBeNull();
  });

  it("refuses a file with more rows than one import will take", () => {
    const rows = Array.from(
      { length: 5001 },
      (_, index) => `Item ${String(index)},ea,P${String(index)},,,,`,
    );

    expect(plan(rows.join("\n")).preview.fileProblem).toMatch(/5000/u);
  });

  it("says so when the file is empty", () => {
    expect(planItemImport("", locations, nothingExisting).preview.fileProblem).toMatch(/empty/u);
  });
});

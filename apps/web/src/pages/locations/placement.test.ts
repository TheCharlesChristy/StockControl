import type { MapLocationView } from "@stockcontrol/contracts";
import { describe, expect, it } from "vitest";

import { boundsOf } from "./geometry";
import { placeNewLocations } from "./placement";

const rack = (
  id: string,
  box: { x: number; y: number; width: number; height: number },
  parentId: string | null = null,
): MapLocationView => ({
  id,
  code: id.toUpperCase(),
  name: id,
  geometry: { kind: "Rectangle", ...box },
  zOrder: 1,
  searchAliases: [],
  status: "Active",
  derivedParentId: parentId,
  depth: parentId === null ? 0 : 1,
  path: id,
  stock: {
    status: "OutOfStock",
    colour: "#000000",
    text: "",
    icon: "",
    itemCount: 0,
    quantity: "0",
    items: [],
  },
});

const overlap = (a: ReturnType<typeof boundsOf>, b: ReturnType<typeof boundsOf>): boolean =>
  a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;

describe("placeNewLocations", () => {
  it("puts new places inside their parent without touching each other", () => {
    const parent = rack("parent", { x: 0.1, y: 0.1, width: 0.4, height: 0.3 });
    const result = placeNewLocations([parent], "parent", 4);

    if (!result.ok) throw new Error("expected a placement");
    expect(result.geometries).toHaveLength(4);
    const boxes = result.geometries.map(boundsOf);
    for (const box of boxes) {
      expect(box.minX).toBeGreaterThanOrEqual(0.1);
      expect(box.maxX).toBeLessThanOrEqual(0.5);
      expect(box.minY).toBeGreaterThanOrEqual(0.1);
      expect(box.maxY).toBeLessThanOrEqual(0.4);
    }
    boxes.forEach((box, index) => {
      boxes.slice(index + 1).forEach((other) => {
        expect(overlap(box, other)).toBe(false);
      });
    });
  });

  it("steers round places already inside the parent", () => {
    const parent = rack("parent", { x: 0.1, y: 0.1, width: 0.4, height: 0.3 });
    const shelf = rack("shelf", { x: 0.1, y: 0.1, width: 0.12, height: 0.09 }, "parent");
    const result = placeNewLocations([parent, shelf], "parent", 1);

    if (!result.ok) throw new Error("expected a placement");
    const placed = boundsOf(
      result.geometries[0] ?? { kind: "Rectangle", x: 0, y: 0, width: 0, height: 0 },
    );
    expect(overlap(placed, boundsOf(shelf.geometry))).toBe(false);
  });

  it("places at the top level when no parent is named, clear of what is there", () => {
    const other = rack("other", { x: 0, y: 0, width: 0.5, height: 0.5 });
    const result = placeNewLocations([other], null, 2);

    if (!result.ok) throw new Error("expected a placement");
    for (const geometry of result.geometries)
      expect(overlap(boundsOf(geometry), boundsOf(other.geometry))).toBe(false);
  });

  it("says so when the parent is full, rather than squeezing in unreadable slivers", () => {
    const parent = rack("parent", { x: 0.1, y: 0.1, width: 0.05, height: 0.03 });
    const result = placeNewLocations([parent], "parent", 12);

    expect(result).toEqual({ ok: false, reason: "NoRoom" });
  });

  it("reports a parent that is not on the map", () => {
    expect(placeNewLocations([], "missing", 1)).toEqual({ ok: false, reason: "ParentMissing" });
  });

  it("ignores archived places, which no longer take up room", () => {
    const parent = rack("parent", { x: 0.1, y: 0.1, width: 0.1, height: 0.07 });
    const archived = {
      ...rack("old", { x: 0.1, y: 0.1, width: 0.1, height: 0.07 }, "parent"),
      status: "Archived" as const,
    };

    expect(placeNewLocations([parent, archived], "parent", 1).ok).toBe(true);
  });
});

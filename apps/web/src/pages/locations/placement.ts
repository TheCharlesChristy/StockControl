import type { MapLocationView } from "@stockcontrol/contracts";
import { geometryContains } from "@stockcontrol/module-locations";

import { boundsOf, type Bounds, type RectangleGeometry } from "./geometry";

export type PlacementResult =
  | { readonly ok: true; readonly geometries: readonly RectangleGeometry[] }
  | { readonly ok: false; readonly reason: "NoRoom" | "ParentMissing" };

/** Space kept clear around each new shape, so neighbours read as separate places. */
const GAP = 0.006;
/** Smallest shape worth drawing; below this it cannot be tapped, let alone read. */
const MIN_WIDTH = 0.03;
const MIN_HEIGHT = 0.022;
/** Each failed attempt retries at this fraction of the size, until it fits or is too small. */
const SHRINK = 0.8;
const MIN_STEP = 0.005;
const WHOLE_MAP: Bounds = { minX: 0, minY: 0, maxX: 1, maxY: 1 };

/** Starting size: a quarter of the way across the parent, within sensible limits. */
const preferredSize = (region: Bounds, nested: boolean): { width: number; height: number } => {
  if (!nested) return { width: 0.14, height: 0.1 };
  const clamp = (value: number, low: number, high: number): number =>
    Math.min(Math.max(value, low), high);
  return {
    width: clamp((region.maxX - region.minX) * 0.28, MIN_WIDTH, 0.12),
    height: clamp((region.maxY - region.minY) * 0.28, MIN_HEIGHT, 0.09),
  };
};

const round = (value: number): number => Math.round(value * 1000) / 1000;

const intersects = (left: Bounds, right: Bounds): boolean =>
  left.minX < right.maxX &&
  left.maxX > right.minX &&
  left.minY < right.maxY &&
  left.maxY > right.minY;

const inflate = (bounds: Bounds, by: number): Bounds => ({
  minX: bounds.minX - by,
  minY: bounds.minY - by,
  maxX: bounds.maxX + by,
  maxY: bounds.maxY + by,
});

const ancestorIdsOf = (
  locations: readonly MapLocationView[],
  parentId: string | null,
): ReadonlySet<string> => {
  const byId = new Map(locations.map((location) => [location.id, location]));
  const chain = new Set<string>();
  let cursor = parentId === null ? undefined : byId.get(parentId);
  while (cursor !== undefined && !chain.has(cursor.id)) {
    chain.add(cursor.id);
    cursor = cursor.derivedParentId === null ? undefined : byId.get(cursor.derivedParentId);
  }
  return chain;
};

/**
 * Finds room for `count` new rectangles inside `parentId`, or on open ground
 * when there is no parent, so a location can be added by name alone.
 *
 * A shape is only ever put where the map's own rules allow it: wholly inside the
 * parent and clear of everything else, so the nesting the server derives from
 * the geometry is the one the person asked for, and no rule is broken before
 * Save. Rather than overlap something it gives up with `NoRoom`, which the
 * caller can say in words — silently placing a shape on top of another would
 * quietly move stock between places.
 *
 * Obstacles are compared by bounding box, which is conservative for polygons:
 * it may refuse a gap a diagonal edge would have allowed, never the reverse.
 */
export function placeNewLocations(
  locations: readonly MapLocationView[],
  parentId: string | null,
  count: number,
): PlacementResult {
  const active = locations.filter((location) => location.status === "Active");
  const parent = parentId === null ? null : active.find((location) => location.id === parentId);
  if (parentId !== null && parent === undefined) return { ok: false, reason: "ParentMissing" };

  /* The parent and what it sits inside may contain the new shape; nothing else may touch it. */
  const allowed = ancestorIdsOf(active, parentId);
  const obstacles = active
    .filter((location) => !allowed.has(location.id))
    .map((location) => inflate(boundsOf(location.geometry), GAP));
  const region = parent === null || parent === undefined ? WHOLE_MAP : boundsOf(parent.geometry);

  let { width, height } = preferredSize(region, parent !== null);
  while (width >= MIN_WIDTH && height >= MIN_HEIGHT) {
    const placed = tryPlace(parent?.geometry, region, obstacles, width, height, count);
    if (placed !== null) return { ok: true, geometries: placed };
    width *= SHRINK;
    height *= SHRINK;
  }
  return { ok: false, reason: "NoRoom" };
}

function tryPlace(
  container: MapLocationView["geometry"] | undefined,
  region: Bounds,
  obstacles: readonly Bounds[],
  width: number,
  height: number,
  count: number,
): readonly RectangleGeometry[] | null {
  const stepX = Math.max(width / 3, MIN_STEP);
  const stepY = Math.max(height / 3, MIN_STEP);
  const taken = [...obstacles];
  const placed: RectangleGeometry[] = [];

  for (let index = 0; index < count; index += 1) {
    const spot = firstFreeSpot(container, region, taken, width, height, stepX, stepY);
    if (spot === null) return null;
    placed.push(spot);
    taken.push(inflate(boundsOf(spot), GAP));
  }
  return placed;
}

function firstFreeSpot(
  container: MapLocationView["geometry"] | undefined,
  region: Bounds,
  taken: readonly Bounds[],
  width: number,
  height: number,
  stepX: number,
  stepY: number,
): RectangleGeometry | null {
  /* Row by row from the top-left, so shelves fill in the order they are read. */
  for (let y = region.minY + GAP; y + height <= region.maxY - GAP + 1e-9; y += stepY) {
    for (let x = region.minX + GAP; x + width <= region.maxX - GAP + 1e-9; x += stepX) {
      const candidate: RectangleGeometry = {
        kind: "Rectangle",
        x: round(x),
        y: round(y),
        width: round(width),
        height: round(height),
      };
      const bounds = boundsOf(candidate);
      if (taken.some((other) => intersects(bounds, other))) continue;
      if (container !== undefined && !geometryContains(container, candidate)) continue;
      return candidate;
    }
  }
  return null;
}

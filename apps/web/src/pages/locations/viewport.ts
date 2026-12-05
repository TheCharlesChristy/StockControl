import { MAP_UNITS, type Point } from "./geometry";

/**
 * The map's pan-and-zoom transform.
 *
 * The canvas deliberately has no `viewBox`: SVG user units are CSS pixels with
 * the origin at the element's top-left, and everything drawn sits inside one
 * group carrying `translate(offsetX offsetY) scale(scale)`. That keeps a single
 * affine under our control — the previous `viewBox` plus `preserveAspectRatio`
 * letterboxed the coordinate system, so pointer maths that measured the element
 * box put shapes somewhere other than the cursor.
 *
 * `scale` maps the 0–100 map-unit square to pixels; `offsetX`/`offsetY` are the
 * pixel position of the map's top-left corner within the canvas.
 */
export interface Viewport {
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Zoom range, expressed as multiples of the scale that fits the canvas. */
export const MIN_SCALE_FACTOR = 0.5;
/* A single shelf is a few percent of the map, so close-ups need real headroom. */
export const MAX_SCALE_FACTOR = 16;
/** Ratio applied by the toolbar's zoom buttons and the +/- keys. */
export const ZOOM_STEP = 1.25;
/** Breathing room left around the map when fitting. */
export const FIT_PADDING = 8;
/** Panning always leaves at least this much of the map on screen. */
const MIN_VISIBLE_PIXELS = 48;

export const identityViewport: Viewport = { scale: 1, offsetX: 0, offsetY: 0 };

/**
 * The scale at which the map exactly fits the canvas — the same result the old
 * `preserveAspectRatio="xMidYMid meet"` produced, so nothing moves visually at
 * 100%.
 */
export const fitScaleFor = (size: Size, padding: number = FIT_PADDING): number => {
  const usableWidth = Math.max(1, size.width - padding * 2);
  const usableHeight = Math.max(1, size.height - padding * 2);
  return Math.max(Number.EPSILON, Math.min(usableWidth, usableHeight) / MAP_UNITS);
};

export const fitViewport = (size: Size, padding: number = FIT_PADDING): Viewport => {
  const scale = fitScaleFor(size, padding);
  return {
    scale,
    offsetX: (size.width - MAP_UNITS * scale) / 2,
    offsetY: (size.height - MAP_UNITS * scale) / 2,
  };
};

/** A region of the map, in 0–100 map units. */
export interface MapRegion {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Screen space taken by floating panels, which framing must keep clear of. */
export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export const noInsets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

export const wholeMapRegion: MapRegion = { minX: 0, minY: 0, maxX: MAP_UNITS, maxY: MAP_UNITS };

export const clampScale = (scale: number, fitScale: number): number =>
  Math.min(Math.max(scale, fitScale * MIN_SCALE_FACTOR), fitScale * MAX_SCALE_FACTOR);

/**
 * Frames `region` in whatever part of the canvas the floating panels leave free.
 * The scale is capped at `maxScale` so a tiny shelf is not blown up until it
 * fills the screen and the map around it is lost.
 */
export const frameRegion = (
  size: Size,
  region: MapRegion,
  insets: Insets = noInsets,
  padding: number = FIT_PADDING,
  maxScale: number = Number.POSITIVE_INFINITY,
): Viewport => {
  const freeWidth = Math.max(1, size.width - insets.left - insets.right - padding * 2);
  const freeHeight = Math.max(1, size.height - insets.top - insets.bottom - padding * 2);
  const regionWidth = Math.max(region.maxX - region.minX, 0.5);
  const regionHeight = Math.max(region.maxY - region.minY, 0.5);
  const scale = Math.min(freeWidth / regionWidth, freeHeight / regionHeight, maxScale);
  const centreX = (region.minX + region.maxX) / 2;
  const centreY = (region.minY + region.maxY) / 2;
  return {
    scale,
    offsetX: insets.left + (size.width - insets.left - insets.right) / 2 - centreX * scale,
    offsetY: insets.top + (size.height - insets.top - insets.bottom) / 2 - centreY * scale,
  };
};

/** The viewport `progress` (0–1) of the way from one framing to another, eased out. */
export const blendViewports = (from: Viewport, to: Viewport, progress: number): Viewport => {
  const eased = 1 - (1 - progress) ** 3;
  return {
    scale: from.scale + (to.scale - from.scale) * eased,
    offsetX: from.offsetX + (to.offsetX - from.offsetX) * eased,
    offsetY: from.offsetY + (to.offsetY - from.offsetY) * eased,
  };
};

/** Canvas-relative pixels to map units (0–100). */
export const screenToMap = (viewport: Viewport, offset: Point): Point => ({
  x: (offset.x - viewport.offsetX) / viewport.scale,
  y: (offset.y - viewport.offsetY) / viewport.scale,
});

/** Map units back to canvas-relative pixels. */
export const mapToScreen = (viewport: Viewport, point: Point): Point => ({
  x: point.x * viewport.scale + viewport.offsetX,
  y: point.y * viewport.scale + viewport.offsetY,
});

/** Canvas-relative pixels to the normalized `[0, 1]` values the API stores. */
export const screenToNormalized = (viewport: Viewport, offset: Point): Point => {
  const point = screenToMap(viewport, offset);
  return { x: point.x / MAP_UNITS, y: point.y / MAP_UNITS };
};

/** Converts a client (viewport) coordinate into a canvas-relative one. */
export const clientToOffset = (rect: DOMRectReadOnly, clientX: number, clientY: number): Point => ({
  x: clientX - rect.left,
  y: clientY - rect.top,
});

export const panBy = (viewport: Viewport, dx: number, dy: number): Viewport => ({
  ...viewport,
  offsetX: viewport.offsetX + dx,
  offsetY: viewport.offsetY + dy,
});

/**
 * Rescales while holding the map point under `anchor` still: from
 * `anchor = map * scale + offset` it follows that
 * `offset' = anchor - (anchor - offset) * (scale' / scale)`.
 */
export const zoomAt = (viewport: Viewport, anchor: Point, nextScale: number): Viewport => {
  const ratio = nextScale / viewport.scale;
  return {
    scale: nextScale,
    offsetX: anchor.x - (anchor.x - viewport.offsetX) * ratio,
    offsetY: anchor.y - (anchor.y - viewport.offsetY) * ratio,
  };
};

/** Keeps the map reachable: it can never be dragged entirely off the canvas. */
export const clampViewport = (viewport: Viewport, size: Size): Viewport => {
  const span = MAP_UNITS * viewport.scale;
  const visible = Math.min(span, MIN_VISIBLE_PIXELS);
  return {
    scale: viewport.scale,
    offsetX: Math.min(Math.max(viewport.offsetX, visible - span), size.width - visible),
    offsetY: Math.min(Math.max(viewport.offsetY, visible - span), size.height - visible),
  };
};

export interface PinchStart {
  readonly viewport: Viewport;
  readonly midpoint: Point;
  readonly distance: number;
}

export const midpointOf = (a: Point, b: Point): Point => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});

export const distanceBetween = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Two-finger zoom: scale about the starting midpoint, then follow the drag. */
export const pinchViewport = (
  start: PinchStart,
  current: { readonly midpoint: Point; readonly distance: number },
  fitScale: number,
): Viewport => {
  const ratio = start.distance === 0 ? 1 : current.distance / start.distance;
  const nextScale = clampScale(start.viewport.scale * ratio, fitScale);
  const zoomed = zoomAt(start.viewport, start.midpoint, nextScale);
  return panBy(
    zoomed,
    current.midpoint.x - start.midpoint.x,
    current.midpoint.y - start.midpoint.y,
  );
};

export const transformAttribute = (viewport: Viewport): string =>
  `translate(${String(viewport.offsetX)} ${String(viewport.offsetY)}) scale(${String(viewport.scale)})`;

/**
 * Toolbar reading. 100% means "fits the canvas", which is what it meant before
 * this change, so the control keeps its old meaning.
 */
export const zoomPercent = (viewport: Viewport, fitScale: number): number =>
  Math.round((viewport.scale / fitScale) * 100);

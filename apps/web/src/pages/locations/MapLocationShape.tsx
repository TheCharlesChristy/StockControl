import type { MapGeometry, MapLocationView } from "@stockcontrol/contracts";
import { memo, useSyncExternalStore, type ReactElement } from "react";

import { selectionStroke, shapeStroke } from "./constants";
import { MAP_UNITS, boundsOf, polylinePoints } from "./geometry";
import type { LiveGeometryStore } from "./live-geometry-store";

/**
 * Rough advance width of one character as a fraction of the font size. The
 * label is a plain sans-serif, so this is close enough to keep text inside its
 * shape without measuring — and measuring would mean a layout read per shape
 * on every frame of a drag.
 */
const CHARACTER_WIDTH_RATIO = 0.55;
/**
 * How much of the available slice a line may fill. The rest is breathing room:
 * text that ends exactly on the edge reads as though it has been cut off by it,
 * and the character-width estimate above is an estimate, so the margin also
 * absorbs the cases where it runs a little narrow.
 */
const FILL_RATIO = 0.86;

interface LabelSpace {
  readonly width: number;
  readonly centreX: number;
}

/**
 * Where a label fits, and how much room it has there.
 *
 * For a polygon the answer comes from the slice of the shape *on the line the
 * label sits on*, not from its bounding box: a trapezoid that tapers towards
 * the bottom is far narrower where the text lands than at its widest point.
 *
 * Both the width and the centre have to come from that slice. Measuring the
 * width there but still centring on the polygon's centroid puts text that fits
 * in the wrong place, and it hangs over one edge anyway — the centroid of a
 * tapering shape is not the middle of any particular line across it.
 */
function labelSpace(geometry: MapLocationView["geometry"], labelY: number): LabelSpace {
  if (geometry.kind === "Rectangle") {
    return {
      width: geometry.width,
      centreX: geometry.x + geometry.width / 2,
    };
  }

  const xs = geometry.points.map((point) => point.x);
  const fallback = {
    width: Math.max(...xs) - Math.min(...xs),
    centreX: (Math.max(...xs) + Math.min(...xs)) / 2,
  };

  /* Where each edge crosses the label's line, giving the slice available there. */
  const crossings: number[] = [];
  for (let index = 0; index < geometry.points.length; index += 1) {
    const start = geometry.points[index];
    const end = geometry.points[(index + 1) % geometry.points.length];
    if (start === undefined || end === undefined) continue;
    if (start.y === end.y) continue;
    if (labelY < Math.min(start.y, end.y) || labelY > Math.max(start.y, end.y)) continue;

    crossings.push(start.x + ((labelY - start.y) / (end.y - start.y)) * (end.x - start.x));
  }

  if (crossings.length < 2) return fallback;

  const left = Math.min(...crossings);
  const right = Math.max(...crossings);

  return { width: right - left, centreX: (left + right) / 2 };
}

/** Cuts `text` to what fits `width`, ending in an ellipsis when it had to. */
function truncateToWidth(text: string, width: number, fontSize: number): string {
  const fits = Math.floor((width * FILL_RATIO) / (fontSize * CHARACTER_WIDTH_RATIO));

  if (fits <= 1) return "";
  return text.length <= fits ? text : `${text.slice(0, fits - 1).trimEnd()}…`;
}

interface MapLocationShapeProps {
  readonly location: MapLocationView;
  readonly selected: boolean;
  readonly editable: boolean;
  readonly colour: string;
  readonly opacity: number;
  /** Ringed because it is one of the places holding the item being looked for. */
  readonly emphasised: boolean;
  readonly store: LiveGeometryStore;
}

interface MapLocationLabelProps {
  readonly location: MapLocationView;
  /** Whether other shapes sit inside this one, which moves its name to the top edge. */
  readonly isParent: boolean;
  readonly scale: number;
  readonly dimmed: boolean;
  readonly store: LiveGeometryStore;
}

const useLiveGeometry = (location: MapLocationView, store: LiveGeometryStore): MapGeometry => {
  const live = useSyncExternalStore(store.subscribe, () => store.getShapeGeometry(location.id));
  return live ?? location.geometry;
};

const geometryCentre = (geometry: MapGeometry): { readonly x: number; readonly y: number } => {
  if (geometry.kind === "Rectangle") {
    return { x: geometry.x + geometry.width / 2, y: geometry.y + geometry.height / 2 };
  }
  const total = geometry.points.reduce(
    (sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }),
    { x: 0, y: 0 },
  );
  return {
    x: total.x / geometry.points.length,
    y: total.y / geometry.points.length,
  };
};

/**
 * One location on the map. The shape is the location — there is no separate
 * region record behind it.
 *
 * Props are pure data — no handlers, no zoom — so this bails out of every
 * render except its own. While a drag is running it reads the moving geometry
 * from the live store; every other shape reads a stable `null` there and React
 * skips it entirely, which is what keeps a drag at one component render a frame.
 */
export const MapLocationShape = memo(function MapLocationShape({
  location,
  selected,
  editable,
  colour,
  opacity,
  emphasised,
  store,
}: MapLocationShapeProps): ReactElement {
  const geometry = useLiveGeometry(location, store);
  const shapeProps = {
    "data-location-id": location.id,
    fill: colour,
    fillOpacity: opacity,
    stroke: selected || emphasised ? selectionStroke : shapeStroke,
    strokeWidth: selected ? 3 : emphasised ? 2.5 : 1,
    vectorEffect: "non-scaling-stroke" as const,
    style: { cursor: editable ? "move" : "pointer" },
  };

  return (
    <g
      id={`map-location-${location.id}`}
      data-location-group-id={location.id}
      role="button"
      aria-label={`${location.name}${location.code === "" ? "" : `, ${location.code}`}`}
      style={{ cursor: editable ? "move" : "pointer" }}
    >
      {geometry.kind === "Rectangle" ? (
        <rect
          {...shapeProps}
          x={geometry.x * MAP_UNITS}
          y={geometry.y * MAP_UNITS}
          width={geometry.width * MAP_UNITS}
          height={geometry.height * MAP_UNITS}
        />
      ) : (
        <polygon {...shapeProps} points={polylinePoints(geometry.points)} />
      )}
    </g>
  );
});

/** The smallest a shape may be, on screen, before its name stops being drawn. */
const LABEL_MIN_WIDTH_PIXELS = 52;
const LABEL_MIN_WIDTH_PIXELS_PARENT = 84;
const LABEL_MIN_HEIGHT_PIXELS = 22;
/** The code is a second line, and only earns its room on a larger shape. */
const CODE_MIN_HEIGHT_PIXELS = 46;
const LABEL_FONT_PIXELS = 12;
const CODE_FONT_PIXELS = 10;
const LINE_GAP_PIXELS = 13;

/**
 * Labels render after all areas, so a nested area can never paint over them.
 *
 * Their size is fixed on screen and their presence depends on room, which is
 * what makes zooming reveal detail the way a map does: far out you read the
 * rooms, close in you read the shelves. The old labels scaled with the map, so
 * they were as unreadable as the shapes they sat on until you were zoomed right
 * in.
 */
export const MapLocationLabel = memo(function MapLocationLabel({
  location,
  isParent,
  scale,
  dimmed,
  store,
}: MapLocationLabelProps): ReactElement {
  const geometry = useLiveGeometry(location, store);
  const bounds = boundsOf(geometry);
  const widthPixels = (bounds.maxX - bounds.minX) * MAP_UNITS * scale;
  const heightPixels = (bounds.maxY - bounds.minY) * MAP_UNITS * scale;
  const empty = <g data-location-label-for={location.id} aria-hidden="true" />;
  const minWidth = isParent ? LABEL_MIN_WIDTH_PIXELS_PARENT : LABEL_MIN_WIDTH_PIXELS;
  if (widthPixels < minWidth || heightPixels < LABEL_MIN_HEIGHT_PIXELS) return empty;

  /* A parent's name sits on its top edge so the shapes inside it stay clear. */
  const nameY = isParent
    ? bounds.minY + (LABEL_FONT_PIXELS * 0.9) / scale / MAP_UNITS
    : geometryCentre(geometry).y;
  const space = labelSpace(geometry, nameY);
  const spacePixels = space.width * MAP_UNITS * scale;
  const nameLine = truncateToWidth(location.name, spacePixels, LABEL_FONT_PIXELS);
  if (nameLine.length === 0) return empty;
  const showCode = location.code.length > 0 && !isParent && heightPixels >= CODE_MIN_HEIGHT_PIXELS;
  const codeLine = showCode ? truncateToWidth(location.code, spacePixels, CODE_FONT_PIXELS) : "";
  const labelX = space.centreX * MAP_UNITS;

  return (
    <g
      data-location-label-for={location.id}
      pointerEvents="none"
      aria-hidden="true"
      opacity={dimmed ? 0.35 : 1}
    >
      <text
        x={labelX}
        y={nameY * MAP_UNITS - (codeLine.length > 0 ? LINE_GAP_PIXELS / 2 / scale : 0)}
        textAnchor="middle"
        dominantBaseline="middle"
        pointerEvents="none"
        fill="#FFFFFF"
        stroke="#071B3A"
        strokeOpacity={0.82}
        strokeWidth={3 / scale}
        paintOrder="stroke"
        fontSize={LABEL_FONT_PIXELS / scale}
        fontWeight="700"
        style={{ userSelect: "none" }}
      >
        <tspan x={labelX}>{nameLine}</tspan>
        {codeLine.length > 0 && (
          <tspan
            x={labelX}
            dy={LINE_GAP_PIXELS / scale}
            fontSize={CODE_FONT_PIXELS / scale}
            fontWeight="500"
          >
            {codeLine}
          </tspan>
        )}
      </text>
    </g>
  );
});

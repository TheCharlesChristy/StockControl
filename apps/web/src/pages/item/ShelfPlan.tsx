import { Box, ButtonBase, Skeleton, Typography } from "@mui/material";
import type {
  ItemDetailView,
  MapGeometry,
  MapLocationView,
  MapView,
} from "@stockcontrol/contracts";
import type { ReactElement } from "react";

import { colours, panel } from "../../theme";

/** The map is a square of this many units, whatever shape the building is. */
const UNITS = 1000;
/** Wide and short, so the plan and the list of shelves fit a phone screen together. */
const HEIGHT_TO_WIDTH = 0.5;
/** The narrowest piece of the map worth drawing: a lone shelf still needs something around it. */
const LEAST_WIDTH = 0.6 * UNITS;
const MARGIN = 15;
const DRAWN_WIDTH_PX = 360;
const TEXT_PX = 15;

interface Box2 {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function boundsOf(geometry: MapGeometry): Box2 {
  if (geometry.kind === "Rectangle") {
    return {
      x: geometry.x * UNITS,
      y: geometry.y * UNITS,
      width: geometry.width * UNITS,
      height: geometry.height * UNITS,
    };
  }
  const xs = geometry.points.map((point) => point.x * UNITS);
  const ys = geometry.points.map((point) => point.y * UNITS);
  const x = Math.min(...xs);
  const y = Math.min(...ys);

  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The whole of what is drawn, without the empty floor around it. */
export function wholeMap(locations: readonly MapLocationView[]): Box2 {
  const all = locations.map((location) => boundsOf(location.geometry));
  const left = Math.min(...all.map((box) => box.x)) - MARGIN;
  const top = Math.min(...all.map((box) => box.y)) - MARGIN;
  const right = Math.max(...all.map((box) => box.x + box.width)) + MARGIN;
  const bottom = Math.max(...all.map((box) => box.y + box.height)) + MARGIN;
  const width = Math.max(right - left, LEAST_WIDTH);

  return { x: (left + right - width) / 2, y: top, width, height: bottom - top };
}

/** The full width of the map, and the strip of it the shelf is in. */
export function stripAround(locations: readonly MapLocationView[], shelf: MapLocationView): Box2 {
  const whole = wholeMap(locations);
  const height = Math.min(whole.height, whole.width * HEIGHT_TO_WIDTH);
  const target = boundsOf(shelf.geometry);
  const wanted = target.y + target.height / 2 - height / 2;

  return {
    ...whole,
    y: Math.max(whole.y, Math.min(wanted, whole.y + whole.height - height)),
    height,
  };
}

/** MAIN-C2 is known as C2 once you are in the store, and a narrow bay has room for no more. */
const shortCode = (code: string): string => code.split("-").at(-1) ?? code;

/** Text that would run over its own edge says less than none. */
function labelFor(code: string, box: Box2, text: number): string | undefined {
  if (text > box.height) return undefined;

  return [code, shortCode(code)].find((label) => label.length * text * 0.6 <= box.width);
}

/** The stores holding a part, fullest first, and the map the fullest one is drawn on. */
export function planFor(
  item: ItemDetailView,
  maps: readonly MapView[],
): { readonly map: MapView; readonly shelf: MapLocationView } | undefined {
  const held = item.balances
    .filter((balance) => balance.kind === "Store" && Number(balance.quantity) > 0)
    .sort((one, other) => Number(other.quantity) - Number(one.quantity));

  for (const balance of held) {
    for (const map of maps) {
      const shelf = map.locations.find((location) => location.id === balance.locationId);
      if (shelf !== undefined) return { map, shelf };
    }
  }

  return undefined;
}

/** The shelves as they are drawn on the map, with the ones holding the part filled in. */
export function StoreDrawing({
  map,
  item,
  view,
  label,
}: {
  readonly map: MapView;
  readonly item: ItemDetailView;
  readonly view: Box2;
  /** Left out where whatever it sits in already says what it shows. */
  readonly label?: string;
}): ReactElement {
  const text = (TEXT_PX / DRAWN_WIDTH_PX) * view.width;
  const holding = new Set(
    item.balances
      .filter((balance) => Number(balance.quantity) > 0)
      .map((balance) => balance.locationId),
  );
  const parents = new Set(map.locations.map((location) => location.derivedParentId));

  return (
    <Box
      component="svg"
      {...(label === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": label })}
      viewBox={[view.x, view.y, view.width, view.height].join(" ")}
      sx={{ display: "block", width: "100%", maxHeight: 240 }}
      preserveAspectRatio="xMinYMid meet"
    >
      {map.background.kind === "FloorPlan" && map.background.downloadPath !== undefined && (
        <image
          href={map.background.downloadPath}
          width={UNITS}
          height={UNITS}
          preserveAspectRatio="xMidYMid slice"
          opacity={0.25}
        />
      )}
      {[...map.locations]
        .sort((one, other) => one.zOrder - other.zOrder)
        .map((location) => {
          const box = boundsOf(location.geometry);
          const here = holding.has(location.id);
          const isParent = parents.has(location.id);
          const code = isParent ? undefined : labelFor(location.code, box, text);
          const shape = {
            fill: here ? colours.blue : isParent ? "transparent" : "#FFFFFF",
            stroke: here ? colours.blue : isParent ? colours.line : colours.edge,
            strokeWidth: 1.5,
            vectorEffect: "non-scaling-stroke",
          } as const;

          return (
            <g key={location.id}>
              {location.geometry.kind === "Rectangle" ? (
                <rect {...box} {...shape} rx={6} />
              ) : (
                <polygon
                  {...shape}
                  points={location.geometry.points
                    .map((point) => `${String(point.x * UNITS)},${String(point.y * UNITS)}`)
                    .join(" ")}
                />
              )}
              {code !== undefined && (
                <text
                  x={box.x + box.width / 2}
                  y={box.y + box.height / 2}
                  dy="0.35em"
                  textAnchor="middle"
                  fontSize={text}
                  fontWeight={here ? 700 : 400}
                  fill={here ? "#FFFFFF" : colours.mute}
                >
                  {code}
                </text>
              )}
            </g>
          );
        })}
    </Box>
  );
}

/**
 * Where to walk to, before reading a code. Only the shelves holding the part
 * are filled in; pressing it opens the whole map.
 */
export function ShelfPlan({
  item,
  maps,
  onOpen,
}: {
  readonly item: ItemDetailView;
  /** Undefined while they are on their way. */
  readonly maps: readonly MapView[] | undefined;
  readonly onOpen: () => void;
}): ReactElement | null {
  const frame = { ...panel, width: "100%", mb: 1.25 } as const;

  if (maps === undefined) {
    return <Skeleton variant="rounded" sx={{ ...frame, height: 190 }} />;
  }
  const plan = planFor(item, maps);
  if (plan === undefined) return null;

  const { map, shelf } = plan;

  return (
    <ButtonBase
      data-help-target="item-location"
      aria-label={`Open the map of ${map.name}, with ${shelf.code} marked`}
      onClick={onOpen}
      sx={{
        ...frame,
        display: "block",
        fontFamily: "inherit",
        px: 2,
        py: 1.5,
        textAlign: "left",
        "&:hover": { bgcolor: colours.selected },
      }}
    >
      <StoreDrawing map={map} view={stripAround(map.locations, shelf)} item={item} />
      <Typography
        component="span"
        variant="body2"
        sx={{ display: "block", mt: 0.75, fontWeight: 700, color: colours.blue }}
      >
        Open the map of {map.name}
      </Typography>
    </ButtonBase>
  );
}

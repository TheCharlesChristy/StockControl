import type { MapGeometry, MapView } from "@stockcontrol/contracts";
import { Box } from "@mui/material";
import { memo, useMemo, type ReactElement, type RefObject } from "react";

import { canvasSurfaceSx, gridLine, mapBorder } from "./constants";
import { DrawPreviewLayer } from "./DrawPreviewLayer";
import { MAP_UNITS, boundsOf } from "./geometry";
import type { EditorMode } from "./editor-state";
import { sortedByZOrder } from "./editor-state";
import type { LiveGeometryStore } from "./live-geometry-store";
import { MapLocationLabel, MapLocationShape } from "./MapLocationShape";
import { MapQuantityBadge } from "./MapQuantityBadge";
import { presentStock } from "./stock-presentation";
import { SelectionHandles } from "./SelectionHandles";
import { useCanvasInteraction } from "./use-canvas-interaction";
import type { MapViewportController } from "./use-map-viewport";
import { transformAttribute } from "./viewport";

interface MapCanvasProps {
  readonly map: MapView;
  /** True while editing: the canvas then moves and draws shapes rather than panning. */
  readonly canEdit: boolean;
  readonly mode: EditorMode;
  readonly snapEnabled: boolean;
  readonly selectedLocationId: string | null;
  readonly colourByStock: boolean;
  /** Quantity held at each place, when the map is showing where one item is. */
  readonly itemQuantities: ReadonlyMap<string, string> | null;
  readonly store: LiveGeometryStore;
  readonly viewport: MapViewportController;
  readonly svgRef: RefObject<SVGSVGElement | null>;
  readonly onSelect: (id: string | null) => void;
  readonly onCommitGeometry: (id: string, geometry: MapGeometry) => void;
  readonly onCreateLocation: (geometry: MapGeometry) => void;
  readonly onRemoveLocation: (id: string) => void;
  readonly onProblem: (message: string) => void;
}

const GRID_ID = "map-editor-grid";
/** Grid spacing in map units — one square is the snap step. */
const GRID_STEP = 1;
/** Shapes the user is not looking for fade back rather than vanish. */
const DIMMED_OPACITY = 0.14;
const NEUTRAL_COLOUR = "#7E8FA6";
/* A shape with others inside it is a backdrop for them, not a thing to read stock from. */
const PARENT_OPACITY = 0.32;
const LEAF_OPACITY = 0.9;
const ARCHIVED_OPACITY = 0.4;

export const MapCanvas = memo(function MapCanvas({
  map,
  canEdit,
  mode,
  snapEnabled,
  selectedLocationId,
  colourByStock,
  itemQuantities,
  store,
  viewport,
  svgRef,
  onSelect,
  onCommitGeometry,
  onCreateLocation,
  onRemoveLocation,
  onProblem,
}: MapCanvasProps): ReactElement {
  const locations = useMemo(() => sortedByZOrder(map.locations), [map.locations]);
  const parentIds = useMemo(
    () =>
      new Set(
        locations
          .filter((location) => location.status === "Active")
          .map((location) => location.derivedParentId),
      ),
    [locations],
  );
  /*
   * With an item picked, everything that holds it, and everything that holds
   * something that holds it, stays visible. A shelf's rack is part of the
   * answer to "where is it" even though nothing is stored on the rack itself.
   */
  const relevantIds = useMemo(() => {
    if (itemQuantities === null) return null;
    const byId = new Map(locations.map((location) => [location.id, location]));
    const relevant = new Set<string>();
    for (const id of itemQuantities.keys()) {
      let cursor = byId.get(id);
      while (cursor !== undefined && !relevant.has(cursor.id)) {
        relevant.add(cursor.id);
        cursor = cursor.derivedParentId === null ? undefined : byId.get(cursor.derivedParentId);
      }
    }
    return relevant;
  }, [itemQuantities, locations]);
  const selectedLocation = useMemo(
    () => locations.find((location) => location.id === selectedLocationId) ?? null,
    [locations, selectedLocationId],
  );

  const interaction = useCanvasInteraction({
    canEdit,
    mode,
    snapEnabled,
    locations,
    selectedLocationId,
    store,
    viewport,
    onSelect,
    onCommitGeometry,
    onCreateLocation,
    onRemoveLocation,
    onProblem,
  });

  const { scale } = viewport.viewport;

  return (
    <Box ref={viewport.attachContainer} sx={canvasSurfaceSx}>
      <svg
        ref={svgRef}
        role="application"
        aria-label={`${map.name} map`}
        aria-activedescendant={
          selectedLocationId === null ? undefined : `map-location-${selectedLocationId}`
        }
        tabIndex={0}
        style={{
          width: "100%",
          height: "100%",
          display: "block",
          touchAction: "none",
          userSelect: "none",
          outlineOffset: -2,
          cursor: interaction.cursor,
        }}
        onPointerDown={interaction.onPointerDown}
        onPointerMove={interaction.onPointerMove}
        onPointerUp={interaction.onPointerUp}
        onPointerCancel={interaction.onPointerCancel}
        onLostPointerCapture={interaction.onLostPointerCapture}
        onKeyDown={interaction.onKeyDown}
        onKeyUp={interaction.onKeyUp}
        onDoubleClick={(event) => {
          /* Double-click zooms in, as on any map; while editing it is left alone. */
          if (canEdit) return;
          event.preventDefault();
          const rect = viewport.refreshRect();
          viewport.zoomToPoint(
            { x: event.clientX - rect.left, y: event.clientY - rect.top },
            scale * 1.8,
          );
        }}
      >
        <defs>
          {/*
           * The grid lives inside the transformed group so it pans and zooms
           * with the map. As a CSS background on the container it stayed put
           * while the content moved, which read as the map sliding on glass.
           */}
          <pattern id={GRID_ID} width={GRID_STEP} height={GRID_STEP} patternUnits="userSpaceOnUse">
            <path
              d={`M ${String(GRID_STEP)} 0 L 0 0 0 ${String(GRID_STEP)}`}
              fill="none"
              stroke={gridLine}
              strokeWidth={0.5}
              vectorEffect="non-scaling-stroke"
            />
          </pattern>
        </defs>
        <g transform={transformAttribute(viewport.viewport)}>
          {/*
            The drawing area and its grid appear only while editing. Looking at
            the map should be shapes on open ground, not shapes on graph paper.
          */}
          {canEdit && (
            <>
              <rect
                x={0}
                y={0}
                width={MAP_UNITS}
                height={MAP_UNITS}
                fill="#FFFFFF"
                stroke={mapBorder}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
              <rect x={0} y={0} width={MAP_UNITS} height={MAP_UNITS} fill={`url(#${GRID_ID})`} />
            </>
          )}
          {map.background.kind === "FloorPlan" && map.background.downloadPath !== undefined && (
            <image
              href={map.background.downloadPath}
              x={0}
              y={0}
              width={MAP_UNITS}
              height={MAP_UNITS}
              preserveAspectRatio="xMidYMid slice"
              opacity={0.28}
              aria-label={map.background.originalFileName ?? "Floor plan"}
            />
          )}
          {locations.map((location) => {
            const relevant = relevantIds === null || relevantIds.has(location.id);
            const holds = itemQuantities?.has(location.id) === true;
            const stock = presentStock(location.stock);
            const baseOpacity =
              location.status === "Archived"
                ? ARCHIVED_OPACITY
                : parentIds.has(location.id)
                  ? PARENT_OPACITY
                  : LEAF_OPACITY;
            return (
              <MapLocationShape
                key={location.id}
                location={location}
                selected={location.id === selectedLocationId}
                editable={canEdit}
                colour={colourByStock ? stock.colour : NEUTRAL_COLOUR}
                opacity={relevant ? baseOpacity : Math.min(baseOpacity, DIMMED_OPACITY)}
                emphasised={holds}
                store={store}
              />
            );
          })}
          <g data-testid="map-location-labels" pointerEvents="none" aria-hidden="true">
            {locations.map((location) => (
              <MapLocationLabel
                key={location.id}
                location={location}
                isParent={parentIds.has(location.id)}
                scale={scale}
                dimmed={relevantIds !== null && !relevantIds.has(location.id)}
                store={store}
              />
            ))}
          </g>
          {itemQuantities !== null && (
            <g data-testid="item-quantities" pointerEvents="none">
              {locations
                .filter((location) => itemQuantities.has(location.id))
                .map((location) => {
                  const bounds = boundsOf(location.geometry);
                  return (
                    <MapQuantityBadge
                      key={location.id}
                      x={bounds.maxX * MAP_UNITS}
                      y={bounds.minY * MAP_UNITS}
                      text={itemQuantities.get(location.id) ?? ""}
                      scale={scale}
                    />
                  );
                })}
            </g>
          )}
          {canEdit && selectedLocation !== null && selectedLocation.status === "Active" && (
            <SelectionHandles location={selectedLocation} scale={scale} store={store} />
          )}
          <DrawPreviewLayer scale={scale} store={store} />
        </g>
      </svg>
    </Box>
  );
});

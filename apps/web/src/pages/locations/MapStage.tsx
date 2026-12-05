import { Box } from "@mui/material";
import type { MapGeometry, MapView } from "@stockcontrol/contracts";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

import type { EditorMode } from "./editor-state";
import { MAP_UNITS, boundsOf, unionBounds } from "./geometry";
import { createLiveGeometryStore } from "./live-geometry-store";
import { MapCanvas } from "./MapCanvas";
import { MapControls } from "./MapControls";
import { useMapViewport } from "./use-map-viewport";
import type { Insets, MapRegion } from "./viewport";

export interface MapStageHandle {
  /** Glides to frame these places, keeping them clear of the panels over the map. */
  readonly flyToLocations: (ids: readonly string[], insets: Insets) => void;
  /** Brings a place into view only if a panel is covering it. */
  readonly revealLocation: (id: string, insets: Insets) => void;
}

interface MapStageProps {
  readonly map: MapView;
  readonly canEdit: boolean;
  readonly editing: boolean;
  readonly mode: EditorMode;
  readonly snapEnabled: boolean;
  readonly selectedLocationId: string | null;
  readonly colourByStock: boolean;
  readonly itemQuantities: ReadonlyMap<string, string> | null;
  /** Screen space the panels over the map take up, which "everything" is framed around. */
  readonly homeInsets: Insets;
  readonly onToggleEditing: () => void;
  readonly onSelect: (id: string | null) => void;
  readonly onCommitGeometry: (id: string, geometry: MapGeometry) => void;
  readonly onCreateLocation: (geometry: MapGeometry) => void;
  readonly onRemoveLocation: (id: string) => void;
  readonly onProblem: (message: string) => void;
  /** Everything floating over the map. Passed in so a pan does not re-render it. */
  readonly children: ReactNode;
}

const regionOf = (geometries: readonly MapGeometry[]): MapRegion | null => {
  const bounds = unionBounds(geometries);
  return bounds === null
    ? null
    : {
        minX: bounds.minX * MAP_UNITS,
        minY: bounds.minY * MAP_UNITS,
        maxX: bounds.maxX * MAP_UNITS,
        maxY: bounds.maxY * MAP_UNITS,
      };
};

/**
 * The map filling its space, with the floating panels on top. It owns pan, zoom
 * and in-flight drag geometry, so none of that re-renders the page that loads
 * the data — the panels arrive as `children` for the same reason.
 */
export const MapStage = forwardRef<MapStageHandle, MapStageProps>(function MapStage(
  {
    map,
    canEdit,
    editing,
    mode,
    snapEnabled,
    selectedLocationId,
    colourByStock,
    itemQuantities,
    homeInsets,
    onToggleEditing,
    onSelect,
    onCommitGeometry,
    onCreateLocation,
    onRemoveLocation,
    onProblem,
    children,
  },
  ref,
): ReactElement {
  const viewport = useMapViewport();
  const [store] = useState(createLiveGeometryStore);
  const svgRef = useRef<SVGSVGElement>(null);
  const mapRef = useRef(map);
  mapRef.current = map;
  const insetsRef = useRef(homeInsets);
  insetsRef.current = homeInsets;
  const { frame, flyTo, reveal, zoomByStep, fit } = viewport;

  /*
   * "Everything" means the area the locations cover, not the whole blank
   * canvas, so a map with a few shelves in one corner opens on them. Only a
   * change of map reframes: reframing on every edit would yank the view away
   * from what someone is in the middle of drawing.
   */
  useEffect(() => {
    frame(
      regionOf(
        mapRef.current.locations
          .filter((location) => location.status === "Active")
          .map((location) => location.geometry),
      ),
      insetsRef.current,
    );
  }, [frame, map.id]);

  const regionFor = useCallback((ids: readonly string[]): MapRegion | null => {
    const wanted = new Set(ids);
    return regionOf(
      mapRef.current.locations
        .filter((location) => wanted.has(location.id))
        .map((location) => location.geometry),
    );
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      flyToLocations: (ids, insets): void => {
        const region = regionFor(ids);
        if (region !== null) flyTo(region, insets);
      },
      revealLocation: (id, insets): void => {
        const location = mapRef.current.locations.find((candidate) => candidate.id === id);
        if (location === undefined) return;
        const bounds = boundsOf(location.geometry);
        reveal(
          {
            minX: bounds.minX * MAP_UNITS,
            minY: bounds.minY * MAP_UNITS,
            maxX: bounds.maxX * MAP_UNITS,
            maxY: bounds.maxY * MAP_UNITS,
          },
          insets,
        );
      },
    }),
    [flyTo, regionFor, reveal],
  );

  const zoomIn = useCallback(() => {
    zoomByStep(1);
  }, [zoomByStep]);
  const zoomOut = useCallback(() => {
    zoomByStep(-1);
  }, [zoomByStep]);

  return (
    <Box
      component="section"
      aria-label="Location map"
      data-help-target="locations-map"
      sx={{ position: "absolute", inset: 0, overflow: "hidden", userSelect: "none" }}
    >
      <MapCanvas
        map={map}
        canEdit={canEdit && editing}
        mode={mode}
        snapEnabled={snapEnabled}
        selectedLocationId={selectedLocationId}
        colourByStock={colourByStock}
        itemQuantities={itemQuantities}
        store={store}
        viewport={viewport}
        svgRef={svgRef}
        onSelect={onSelect}
        onCommitGeometry={onCommitGeometry}
        onCreateLocation={onCreateLocation}
        onRemoveLocation={onRemoveLocation}
        onProblem={onProblem}
      />
      <MapControls
        canEdit={canEdit}
        editing={editing}
        onZoomIn={zoomIn}
        onZoomOut={zoomOut}
        onFit={fit}
        onToggleEditing={onToggleEditing}
      />
      {children}
    </Box>
  );
});

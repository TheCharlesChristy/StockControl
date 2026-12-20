import CancelRounded from "@mui/icons-material/CancelRounded";
import CheckRounded from "@mui/icons-material/CheckRounded";
import Inventory2Rounded from "@mui/icons-material/Inventory2Rounded";
import KeyboardArrowDownRounded from "@mui/icons-material/KeyboardArrowDownRounded";
import LayersRounded from "@mui/icons-material/LayersRounded";
import MapRounded from "@mui/icons-material/MapRounded";
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  ListItemIcon,
  Menu,
  MenuItem,
  Paper,
  Stack,
  Typography,
  useMediaQuery,
  type Theme,
} from "@mui/material";
import type {
  CreateMapRequest,
  ItemSummaryView,
  LocationBalanceView,
  LocationSearchResult,
  MapGeometry,
} from "@stockcontrol/contracts";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactElement,
} from "react";

import { useSearchParams } from "react-router-dom";

import { ApiError } from "../api/ApiClient";
import { useApi, useResource } from "../api/ApiContext";
import { useCapability } from "../auth/useCapability";
import { useDebouncedValue } from "../hooks/use-debounced-value";
import { AddLocationDialog, type NewLocationRequest } from "./locations/AddLocationDialog";
import {
  EditToolbar,
  Notice,
  RuleViolations,
  SaveBar,
  type MapNotice,
} from "./locations/EditPanels";
import {
  createLocationId,
  editorReducer,
  initialEditor,
  toInputs,
  type EditorAction,
  type EditorMode,
} from "./locations/editor-state";
import { MIN_SEARCH_LENGTH, MapSearch } from "./locations/MapSearch";
import { MapStage, type MapStageHandle } from "./locations/MapStage";
import { validateMapRules } from "./locations/map-rules";
import { NewMapDialog } from "./locations/NewMapDialog";
import { PEEK_HEIGHT_PIXELS, PlaceCard } from "./locations/PlaceCard";
import { placeNewLocations } from "./locations/placement";
import { formatQuantity, legend } from "./locations/stock-presentation";
import type { Insets } from "./locations/viewport";

const SEARCH_DEBOUNCE_MS = 250;
const NOTICE_SECONDS = 5;
const SEARCH_RESULT_LIMIT = 5;
/** Floating panels' footprint, so a place that is flown to lands in the clear. */
const DESKTOP_CARD_INSET = 404;

interface PickedItem {
  readonly item: ItemSummaryView;
  readonly status: "loading" | "ready" | "failed";
  readonly balances: readonly LocationBalanceView[];
  /** Another map that holds it, found when none of the places on this map do. */
  readonly otherMapId: string | null;
}

interface PendingFocus {
  readonly ids: readonly string[];
  readonly select: boolean;
  /** Only bring it into view, above whatever covers the map, rather than zoom to it. */
  readonly reveal?: boolean;
}

/** Height of the edit tool bar and the gap under it. */
const EDIT_TOOLBAR_INSET = 72;

const visuallyHiddenSx = {
  position: "absolute",
  width: "1px",
  height: "1px",
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
} as const;

/**
 * The locations screen: a map filling the page, as on a mapping app. Search
 * finds a place or an item and flies there, tapping a place opens what it holds,
 * and the pencil turns on the editing tools for those who may use them.
 *
 * Nesting is never edited here: it is worked out from where shapes are drawn,
 * which is why adding a location by name places it inside its parent for you.
 *
 * This component loads data and owns the committed editor state. Pan, zoom and
 * in-flight drag geometry live in `MapStage`, which is what keeps a drag from
 * re-rendering the page.
 */
export function LocationsPage(): ReactElement {
  /*
   * "Try again" starts the screen afresh. The loading hook keeps showing the
   * last failure until the next answer arrives, so retrying in place left the
   * error on screen with no sign that anything was happening.
   */
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback((): void => {
    setAttempt((count) => count + 1);
  }, []);
  return <LocationsScreen key={attempt} onRetry={retry} />;
}

function LocationsScreen({ onRetry }: { readonly onRetry: () => void }): ReactElement {
  const api = useApi();
  /*
   * Editing the map is one capability, resolved through the shared role map
   * rather than a role name, so a change to ROLE_CAPABILITIES carries this
   * screen with it. The server checks the same capability again.
   */
  const canEdit = useCapability("manageLocations");
  const isDesktop = useMediaQuery((theme: Theme) => theme.breakpoints.up("md"));
  const [mapId, setMapId] = useState<string | null>(null);
  const [editor, dispatch] = useReducer(editorReducer, initialEditor);
  /*
   * The header search sends people here with `?find=`, so the map opens already
   * searching for the place they picked.
   */
  const [searchParams] = useSearchParams();
  const initialFind = searchParams.get("find") ?? "";
  const [query, setQuery] = useState(initialFind);
  const [searchOpen, setSearchOpen] = useState(initialFind !== "");
  const debouncedQuery = useDebouncedValue(query.trim(), SEARCH_DEBOUNCE_MS);
  const [editing, setEditing] = useState(false);
  const [colourByStock, setColourByStock] = useState(true);
  const [notice, setNotice] = useState<MapNotice | null>(null);
  const [saving, setSaving] = useState(false);
  const [creatingMap, setCreatingMap] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newMapOpen, setNewMapOpen] = useState(false);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [mapMenu, setMapMenu] = useState<HTMLElement | null>(null);
  const [picked, setPicked] = useState<PickedItem | null>(null);
  /*
   * A request to fly somewhere, kept in a ref because it is an instruction to
   * the map, not something to render. The counter wakes the effect that carries
   * it out once the map holds what was asked for.
   */
  const pendingFocus = useRef<PendingFocus | null>(null);
  const [focusRequests, countFocusRequest] = useReducer((count: number) => count + 1, 0);
  const focusOn = useCallback((ids: readonly string[], select: boolean, reveal = false): void => {
    pendingFocus.current = { ids, select, reveal };
    countFocusRequest();
  }, []);
  const stageRef = useRef<MapStageHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const mapList = useResource(useCallback((signal: AbortSignal) => api.listMaps(signal), [api]));
  const maps = useMemo(() => mapList.data ?? [], [mapList.data]);
  const selectedMapId = mapId ?? maps[0]?.id ?? null;
  const persistedMapId = editor.persisted?.id ?? null;
  const persistedRevision = editor.persisted?.revision ?? -1;

  /*
   * Resolves to nothing, rather than rejecting, while the list of maps is still
   * on its way. A rejection here left the resource in its "error" state, and the
   * hook does not go back to "loading" for the next request, so a slow
   * connection showed "The map could not be loaded" for as long as the map
   * itself took to arrive.
   */
  const mapResource = useResource(
    useCallback(
      (signal: AbortSignal) =>
        selectedMapId === null ? Promise.resolve(null) : api.getMap(selectedMapId, signal),
      [api, selectedMapId],
    ),
  );
  const searchReady = debouncedQuery.length >= MIN_SEARCH_LENGTH;
  const locationSearch = useResource(
    useCallback(
      (signal: AbortSignal) =>
        searchReady ? api.searchLocations(debouncedQuery, signal) : Promise.resolve([]),
      [api, debouncedQuery, searchReady],
    ),
  );
  const itemSearch = useResource(
    useCallback(
      (signal: AbortSignal) =>
        searchReady
          ? api.listItems({ search: debouncedQuery, limit: SEARCH_RESULT_LIMIT }, signal)
          : Promise.resolve(null),
      [api, debouncedQuery, searchReady],
    ),
  );

  /*
   * Adopt what the server sends, unless we already hold something newer. A save
   * leaves the page a revision ahead of the last fetch, and loading that stale
   * copy over it would throw the selection away the moment you pressed Save.
   */
  useEffect(() => {
    const fetched = mapResource.data;
    if (fetched === undefined || fetched === null) return;
    if (fetched.id === persistedMapId && fetched.revision <= persistedRevision) return;
    dispatch({ type: "load", map: fetched });
  }, [mapResource.data, persistedMapId, persistedRevision]);

  const draft = editor.draft;
  const locations = useMemo(() => draft?.locations ?? [], [draft]);
  const selected = useMemo(
    () => locations.find((location) => location.id === editor.selectedLocationId) ?? null,
    [editor.selectedLocationId, locations],
  );
  const insideSelected = useMemo(
    () =>
      selected === null
        ? []
        : locations
            .filter(
              (location) =>
                location.derivedParentId === selected.id && location.status === "Active",
            )
            .sort((left, right) => left.name.localeCompare(right.name, "en-GB")),
    [locations, selected],
  );
  const ruleViolations = useMemo(() => validateMapRules(locations), [locations]);
  const selectedMap = useMemo(
    () => maps.find((map) => map.id === selectedMapId),
    [maps, selectedMapId],
  );
  const mapName = draft?.name ?? selectedMap?.name ?? "Locations";

  /*
   * Where the item being looked for is held on this map. Balances at job sites
   * and on other maps have no shape here, so they are counted but not drawn.
   */
  const itemView = useMemo(() => {
    if (picked === null || picked.status !== "ready") return null;
    const onMap = new Set(locations.map((location) => location.id));
    const quantities = new Map<string, string>();
    let elsewhere = 0;
    for (const balance of picked.balances) {
      const quantity = Number(balance.quantity);
      if (quantity <= 0) continue;
      if (onMap.has(balance.locationId))
        quantities.set(balance.locationId, formatQuantity(balance.quantity));
      else elsewhere += quantity;
    }
    return { quantities, elsewhere };
  }, [locations, picked]);
  const itemQuantities =
    itemView !== null && itemView.quantities.size > 0 ? itemView.quantities : null;

  const notify = useCallback((severity: MapNotice["severity"], message: string): void => {
    setNotice({ severity, message });
  }, []);
  const dismissNotice = useCallback((): void => {
    setNotice(null);
  }, []);
  useEffect(() => {
    if (notice === null || notice.action !== undefined) return;
    const timer = setTimeout(() => {
      setNotice(null);
    }, NOTICE_SECONDS * 1000);
    return (): void => {
      clearTimeout(timer);
    };
  }, [notice]);

  /*
   * What covers the map, so framing leaves the shape clear of it: the card, and
   * in edit mode the tool bar along the bottom.
   */
  const insetsFor = useCallback(
    (cardOpen: boolean): Insets => {
      const toolbar = editing ? EDIT_TOOLBAR_INSET : 0;
      return isDesktop
        ? {
            top: 112,
            right: 72,
            bottom: 16 + toolbar,
            left: cardOpen ? DESKTOP_CARD_INSET : 16,
          }
        : {
            top: 120,
            right: 72,
            bottom: (cardOpen ? PEEK_HEIGHT_PIXELS + 16 : 16) + toolbar,
            left: 12,
          };
    },
    [editing, isDesktop],
  );

  /*
   * Flying to something waits until the map holds it: it may be on a map still
   * loading. Of several, only those drawn on this map are flown to — an item can
   * also be at a job site, which has no shape.
   */
  useEffect(() => {
    const request = pendingFocus.current;
    if (request === null) return;
    const present = request.ids.filter((id) => locations.some((location) => location.id === id));
    const first = present[0];
    if (first === undefined) return;
    pendingFocus.current = null;
    if (request.reveal === true) {
      stageRef.current?.revealLocation(first, insetsFor(true));
      return;
    }
    if (request.select) {
      dispatch({ type: "select", id: first });
      setSheetExpanded(false);
    }
    /* Framed with what each sits inside, so the view shows where it is, not just what it is. */
    const context = new Set(present);
    for (const id of present) {
      const parent = locations.find((location) => location.id === id)?.derivedParentId;
      if (parent !== null && parent !== undefined) context.add(parent);
    }
    stageRef.current?.flyToLocations([...context], insetsFor(request.select));
    /* focusRequests is not read: a new request is what asks this to run again. */
  }, [focusRequests, insetsFor, locations]);

  const reportFailure = useCallback(
    (error: unknown, fallback: string): void => {
      if (error instanceof ApiError && error.status === 409) {
        setNotice({
          severity: "warning",
          message: "Someone else has saved this map. Your changes are still here.",
          action: {
            label: "Reload latest",
            run: () => {
              setNotice(null);
              mapResource.reload();
            },
          },
        });
        return;
      }
      notify("error", error instanceof Error ? error.message : fallback);
    },
    [mapResource, notify],
  );

  /** Saves `next` as the whole map, which is how the server takes a map. */
  const persist = useCallback(
    (next: NonNullable<typeof draft>, success: string): void => {
      if (!canEdit || editor.persisted === null) return;
      if (validateMapRules(next.locations).length > 0) {
        notify("error", "Cannot save with rule violations");
        return;
      }
      setSaving(true);
      api
        .saveMap(next.id, {
          expectedRevision: editor.persisted.revision,
          locations: toInputs(next),
        })
        .then((saved) => {
          dispatch({ type: "saved", map: saved });
          notify("success", success);
        })
        .catch((error: unknown) => {
          reportFailure(error, "The map could not be saved");
        })
        .finally(() => {
          setSaving(false);
        });
    },
    [api, canEdit, editor.persisted, notify, reportFailure],
  );

  const save = useCallback((): void => {
    if (draft !== null) persist(draft, "Map saved");
  }, [draft, persist]);

  /*
   * A change made from the card saves at once, along with anything already
   * waiting in the draft. The reducer runs here as well as in `dispatch` so the
   * map being saved is the one the screen will show.
   */
  const changeAndSave = useCallback(
    (action: EditorAction, success: string): void => {
      const next = editorReducer(editor, action);
      dispatch(action);
      if (next.draft !== null) persist(next.draft, success);
    },
    [editor, persist],
  );

  const uploadFloorPlan = useCallback(
    (file: File): void => {
      if (!canEdit || draft === null || editor.persisted === null) return;
      if (ruleViolations.length > 0) {
        notify("error", "Cannot save with rule violations");
        return;
      }
      if (file.type !== "image/png" && file.type !== "image/jpeg") {
        notify("error", "Choose a PNG or JPEG floor plan.");
        return;
      }
      const reader = new FileReader();
      reader.addEventListener("error", () => {
        notify("error", "That floor plan could not be read.");
      });
      reader.addEventListener("load", () => {
        const value = typeof reader.result === "string" ? reader.result : "";
        setSaving(true);
        api
          .uploadFloorPlan(draft.id, {
            expectedRevision: editor.persisted?.revision ?? draft.revision,
            locations: toInputs(draft),
            originalFileName: file.name,
            mediaType: file.type as "image/png" | "image/jpeg",
            contentBase64: value.split(",", 2)[1] ?? "",
          })
          .then((saved) => {
            dispatch({ type: "saved", map: saved });
            notify("success", "Floor plan uploaded and map saved");
          })
          .catch((error: unknown) => {
            reportFailure(error, "The floor plan could not be uploaded");
          })
          .finally(() => {
            setSaving(false);
          });
      });
      reader.readAsDataURL(file);
    },
    [api, canEdit, draft, editor.persisted, notify, reportFailure, ruleViolations.length],
  );

  const createMap = useCallback(
    (request: CreateMapRequest): void => {
      setCreatingMap(true);
      api
        .createMap(request)
        .then((created) => {
          setNewMapOpen(false);
          setMapId(created.id);
          dispatch({ type: "load", map: created });
          notify("success", "Map created");
          mapList.reload();
        })
        .catch((error: unknown) => {
          reportFailure(error, "The map could not be created");
        })
        .finally(() => {
          setCreatingMap(false);
        });
    },
    [api, mapList, notify, reportFailure],
  );

  /* Moving to another map would silently drop what has not been saved. */
  const guardUnsaved = useCallback((): boolean => {
    if (!editor.dirty) return false;
    notify("warning", "Save or revert your changes before opening another map.");
    return true;
  }, [editor.dirty, notify]);

  const pickLocation = useCallback(
    (result: LocationSearchResult): void => {
      if (result.mapId !== null && result.mapId !== selectedMapId) {
        if (guardUnsaved()) return;
        setMapId(result.mapId);
      }
      setQuery("");
      setSearchOpen(false);
      setPicked(null);
      focusOn([result.id], true);
    },
    [focusOn, guardUnsaved, selectedMapId],
  );

  const pickItem = useCallback(
    (item: ItemSummaryView): void => {
      setQuery("");
      setSearchOpen(false);
      dispatch({ type: "select", id: null });
      setPicked({ item, status: "loading", balances: [], otherMapId: null });
      api
        .getItem(item.id)
        .then(async (detail) => {
          const held = detail.balances
            .filter((balance) => Number(balance.quantity) > 0)
            .sort((left, right) => Number(right.quantity) - Number(left.quantity));
          const heldIds = new Set(held.map((balance) => balance.locationId));
          const here = locations.filter((location) => heldIds.has(location.id)).map((l) => l.id);
          /*
           * Nothing on this map holds it, but a store on another one might. A
           * balance only names its location, so ask which map draws it.
           */
          let otherMapId: string | null = null;
          const elsewhere = held.find((balance) => balance.kind === "Store");
          if (here.length === 0 && elsewhere !== undefined) {
            const found = await api.searchLocations(elsewhere.locationCode);
            otherMapId = found.find((result) => result.id === elsewhere.locationId)?.mapId ?? null;
          }
          setPicked((current) =>
            current?.item.id === item.id
              ? { item, status: "ready", balances: detail.balances, otherMapId }
              : current,
          );
          if (here.length > 0) focusOn(here, false);
        })
        .catch(() => {
          setPicked((current) =>
            current?.item.id === item.id ? { ...current, status: "failed" } : current,
          );
        });
    },
    [api, focusOn, locations],
  );

  const selectOnMap = useCallback(
    (id: string | null): void => {
      dispatch({ type: "select", id });
      setSheetExpanded(false);
      /*
       * Not while editing: a shape is selected the moment it is pressed, and the
       * view moving under a finger that is about to drag it would throw the
       * shape off wherever it was being taken.
       */
      if (id !== null && !editing) stageRef.current?.revealLocation(id, insetsFor(true));
    },
    [editing, insetsFor],
  );
  const commitGeometry = useCallback((id: string, geometry: MapGeometry): void => {
    dispatch({ type: "commit-geometry", id, geometry });
  }, []);
  const createLocation = useCallback(
    (geometry: MapGeometry): void => {
      /*
       * A shape drawn low on a phone lands under the card that opens for it, so
       * it is brought up into view once the map holds it.
       */
      const id = createLocationId();
      dispatch({ type: "add-location", geometry, id });
      setSheetExpanded(false);
      focusOn([id], false, true);
    },
    [focusOn],
  );
  const removeLocation = useCallback((id: string): void => {
    dispatch({ type: "remove-location", id });
  }, []);
  const changeMode = useCallback((mode: EditorMode): void => {
    dispatch({ type: "mode", mode });
  }, []);
  const toggleSnap = useCallback((): void => {
    dispatch({ type: "toggle-snap" });
  }, []);
  const toggleEditing = useCallback((): void => {
    setEditing((current) => {
      if (current) dispatch({ type: "mode", mode: "select" });
      return !current;
    });
    setSheetExpanded(false);
  }, []);

  const addLocations = useCallback(
    (request: NewLocationRequest): void => {
      if (draft === null) return;
      const placed = placeNewLocations(draft.locations, request.parentId, request.names.length);
      if (!placed.ok) {
        const parent = locations.find((location) => location.id === request.parentId);
        setAddOpen(false);
        notify(
          "error",
          placed.reason === "ParentMissing"
            ? "That location is no longer on the map."
            : parent === undefined
              ? "There is no free space left on the map. Make some room first."
              : `There is no room left inside ${parent.name}. Make it bigger on the map first.`,
        );
        return;
      }
      const ids = request.names.map(() => createLocationId());
      let next = editor;
      request.names.forEach((name, index) => {
        const geometry = placed.geometries[index];
        if (geometry === undefined) return;
        const action: EditorAction = { type: "add-location", geometry, name, id: ids[index] ?? "" };
        dispatch(action);
        next = editorReducer(next, action);
      });
      setAddOpen(false);
      setPicked(null);
      const parentName = locations.find((location) => location.id === request.parentId)?.name;
      const what =
        request.names.length === 1 ? "Location" : `${String(request.names.length)} locations`;
      if (next.draft !== null) {
        persist(
          next.draft,
          `${what} added${parentName === undefined ? "" : ` inside ${parentName}`} and saved.`,
        );
      }
      focusOn(ids, true);
    },
    [draft, editor, focusOn, locations, notify, persist],
  );

  const startAdding = useCallback((): void => {
    setAddOpen(true);
  }, []);

  /* ----- Pieces of the screen ----- */

  const noMaps = mapList.status === "ready" && maps.length === 0;
  /*
   * Until the list of maps arrives there is no map to ask for, so the map's own
   * request has nothing to fail on yet: only the list's failure counts then.
   */
  const mapFailed =
    !noMaps &&
    (mapList.status === "error" ||
      (selectedMapId !== null && mapResource.status === "error" && draft?.id !== selectedMapId));
  const loadingMap = !noMaps && !mapFailed && (draft === null || draft.id !== selectedMapId);

  const otherMapId = picked?.otherMapId ?? null;
  const otherMap = otherMapId === null ? undefined : maps.find((map) => map.id === otherMapId);

  const mapChips = (
    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ px: 1.25, pb: 1.25 }}>
      {picked === null ? (
        <>
          <Chip
            icon={<MapRounded />}
            label={
              <Stack direction="row" alignItems="center" component="span">
                {mapName}
                <KeyboardArrowDownRounded fontSize="small" />
              </Stack>
            }
            aria-haspopup="menu"
            onClick={(event) => {
              setMapMenu(event.currentTarget);
            }}
            variant="outlined"
            sx={{ minHeight: 32, maxWidth: "100%" }}
          />
          <Chip
            icon={<LayersRounded />}
            label="Stock colours"
            aria-pressed={colourByStock}
            onClick={() => {
              setColourByStock((current) => !current);
            }}
            color={colourByStock ? "primary" : "default"}
            variant={colourByStock ? "filled" : "outlined"}
            sx={{ minHeight: 32 }}
          />
        </>
      ) : (
        <Chip
          icon={
            picked.status === "loading" ? (
              <CircularProgress size={14} aria-label="Finding it" />
            ) : (
              <Inventory2Rounded />
            )
          }
          color="primary"
          label={
            picked.status === "loading"
              ? `Finding ${picked.item.name}…`
              : picked.status === "failed"
                ? `Could not find where ${picked.item.name} is`
                : itemView === null
                  ? picked.item.name
                  : itemView.quantities.size > 0
                    ? `${picked.item.name} · ${String(itemView.quantities.size)} ${itemView.quantities.size === 1 ? "location" : "locations"} here`
                    : otherMap !== undefined
                      ? `${picked.item.name} is on ${otherMap.name} · open it`
                      : `${picked.item.name} is not stored on this map`
          }
          onClick={
            otherMap === undefined || itemView?.quantities.size !== 0
              ? undefined
              : () => {
                  if (guardUnsaved()) return;
                  /* The item stays picked: once that map loads, the places holding it light up. */
                  setMapId(otherMap.id);
                  focusOn(
                    picked.balances
                      .filter((balance) => Number(balance.quantity) > 0)
                      .map((balance) => balance.locationId),
                    false,
                  );
                }
          }
          deleteIcon={<CancelRounded titleAccess="Stop showing this item" />}
          onDelete={() => {
            setPicked(null);
          }}
          sx={{ minHeight: 32, maxWidth: "100%" }}
        />
      )}
    </Stack>
  );

  const cardVisible = selected !== null && !searchOpen;
  const bottomOffset = isDesktop
    ? 12
    : cardVisible && !sheetExpanded
      ? PEEK_HEIGHT_PIXELS + 12
      : 12;

  return (
    <Box
      sx={{
        position: "relative",
        flex: 1,
        minHeight: 0,
        height: "100%",
        overflow: "hidden",
        bgcolor: "#F8FAFC",
      }}
    >
      <Typography variant="h1" sx={visuallyHiddenSx}>
        Locations: {mapName}
      </Typography>

      {draft !== null && !loadingMap && !noMaps && (
        <MapStage
          ref={stageRef}
          map={draft}
          canEdit={canEdit}
          editing={editing && canEdit}
          mode={editor.mode}
          snapEnabled={editor.snapEnabled}
          selectedLocationId={editor.selectedLocationId}
          colourByStock={colourByStock}
          itemQuantities={itemQuantities}
          homeInsets={insetsFor(false)}
          onToggleEditing={toggleEditing}
          onSelect={selectOnMap}
          onCommitGeometry={commitGeometry}
          onCreateLocation={createLocation}
          onRemoveLocation={removeLocation}
          onProblem={(message) => {
            notify("error", message);
          }}
        >
          <MapSearch
            query={query}
            open={searchOpen}
            searching={
              searchReady &&
              (debouncedQuery !== query.trim() || locationSearch.status === "loading")
            }
            locationResults={searchReady ? (locationSearch.data ?? []) : []}
            itemResults={searchReady ? (itemSearch.data?.rows ?? []) : []}
            onQueryChange={setQuery}
            onOpenChange={setSearchOpen}
            onPickLocation={pickLocation}
            onPickItem={pickItem}
          >
            {mapChips}
          </MapSearch>

          {locations.length === 0 && (
            <Paper
              elevation={2}
              sx={{
                position: "absolute",
                left: "50%",
                top: "50%",
                transform: "translate(-50%, -50%)",
                zIndex: 2,
                p: 3,
                width: "min(360px, calc(100% - 96px))",
                textAlign: "center",
                borderRadius: 3,
              }}
            >
              <Typography variant="h3" component="h2" sx={{ fontSize: "1.15rem" }}>
                Nothing on this map yet
              </Typography>
              <Typography color="text.secondary" sx={{ mt: 0.75 }}>
                {canEdit
                  ? "Add the first place stock sits, such as a rack or a van shelf."
                  : "Nothing has been added to this map."}
              </Typography>
              {canEdit && (
                <Button variant="contained" onClick={startAdding} sx={{ mt: 2 }}>
                  Add a location
                </Button>
              )}
            </Paper>
          )}

          {selected !== null && !searchOpen && (
            <PlaceCard
              location={selected}
              inside={insideSelected}
              canEdit={canEdit}
              startRenaming={selected.code === "" && selected.name === "New location"}
              busy={saving}
              isDesktop={isDesktop}
              expanded={sheetExpanded}
              onToggleExpanded={() => {
                setSheetExpanded((current) => !current);
              }}
              onClose={() => {
                dispatch({ type: "select", id: null });
              }}
              onZoomTo={() => {
                stageRef.current?.flyToLocations([selected.id], insetsFor(true));
              }}
              onSelect={(id) => {
                dispatch({ type: "select", id });
                setSheetExpanded(false);
                stageRef.current?.flyToLocations([id], insetsFor(true));
              }}
              onEditOnMap={() => {
                setEditing(true);
                setSheetExpanded(false);
              }}
              onRename={(name) => {
                changeAndSave(
                  { type: "patch-location", id: selected.id, changes: { name } },
                  "Name saved",
                );
              }}
              onToggleArchived={() => {
                const archiving = selected.status === "Active";
                changeAndSave(
                  {
                    type: "patch-location",
                    id: selected.id,
                    changes: { status: archiving ? "Archived" : "Active" },
                  },
                  archiving ? `${selected.name} archived` : `${selected.name} restored`,
                );
              }}
              onAliases={(aliases) => {
                changeAndSave(
                  { type: "patch-location", id: selected.id, changes: { searchAliases: aliases } },
                  "Search names saved",
                );
              }}
              onReorder={(direction) => {
                dispatch({ type: "reorder-location", id: selected.id, direction });
              }}
              onRemove={() => {
                removeLocation(selected.id);
              }}
            />
          )}

          <Stack
            spacing={1}
            alignItems="center"
            sx={{
              position: "absolute",
              left: { xs: 12, md: cardVisible ? DESKTOP_CARD_INSET : 12 },
              right: 12,
              bottom: bottomOffset,
              zIndex: 5,
              pointerEvents: "none",
              "& > *": { pointerEvents: "auto" },
            }}
          >
            {notice !== null && <Notice notice={notice} onClose={dismissNotice} />}
            {editing && canEdit && ruleViolations.length > 0 && (
              <RuleViolations violations={ruleViolations} />
            )}
            {canEdit && editor.dirty && (
              <SaveBar
                saving={saving}
                onSave={save}
                onRevert={() => {
                  dispatch({ type: "revert" });
                }}
              />
            )}
            {editing && canEdit && (
              <EditToolbar
                mode={editor.mode}
                snapEnabled={editor.snapEnabled}
                onModeChange={changeMode}
                onToggleSnap={toggleSnap}
                onAdd={startAdding}
                onUploadClick={() => {
                  fileInput.current?.click();
                }}
              />
            )}
          </Stack>

          {isDesktop && (
            <Paper
              elevation={2}
              sx={{
                position: "absolute",
                right: 12,
                bottom: 12,
                zIndex: 2,
                px: 1.5,
                py: 0.75,
                borderRadius: 3,
              }}
              aria-label="Map colours"
            >
              <Stack direction="row" spacing={1.5}>
                {legend.map((entry) => (
                  <Stack key={entry.tone} direction="row" spacing={0.5} alignItems="center">
                    <Box
                      aria-hidden="true"
                      sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: entry.colour }}
                    />
                    <Typography variant="caption">{entry.label}</Typography>
                  </Stack>
                ))}
              </Stack>
            </Paper>
          )}
        </MapStage>
      )}

      {/*
       * Mounted only for a role that may upload. A control nobody is allowed to
       * use should not be in the tree at all — this matches the button that opens it.
       */}
      {canEdit && (
        <input
          ref={fileInput}
          hidden
          type="file"
          accept="image/png,image/jpeg"
          aria-label="Upload floor plan"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file !== undefined) uploadFloorPlan(file);
          }}
        />
      )}

      {(loadingMap || mapFailed || noMaps) && (
        <Stack
          alignItems="center"
          justifyContent="center"
          spacing={1.5}
          sx={{ position: "absolute", inset: 0, p: 3, textAlign: "center" }}
        >
          {noMaps ? (
            <>
              <Box
                sx={{
                  display: "grid",
                  placeItems: "center",
                  width: 56,
                  height: 56,
                  borderRadius: "50%",
                  color: "primary.main",
                  bgcolor: "#E8EEF9",
                }}
              >
                <MapRounded />
              </Box>
              <Typography variant="h3" component="h2">
                No map yet
              </Typography>
              <Typography color="text.secondary" sx={{ maxWidth: 420 }}>
                {canEdit
                  ? "Name your first map, such as “Main stockroom”. Then add the racks and shelves inside it."
                  : "Nobody has set up a map yet. Ask an Office or Admin user to create one."}
              </Typography>
              {canEdit && (
                <Button
                  variant="contained"
                  onClick={() => {
                    setNewMapOpen(true);
                  }}
                >
                  Create a map
                </Button>
              )}
            </>
          ) : mapFailed ? (
            <>
              <Typography variant="h3" component="h2">
                The map could not be loaded
              </Typography>
              <Typography color="text.secondary" sx={{ maxWidth: 420 }}>
                Check your connection, then try again. Nothing has been changed.
              </Typography>
              <Button variant="outlined" onClick={onRetry}>
                Try again
              </Button>
            </>
          ) : (
            <Stack
              role="status"
              aria-live="polite"
              alignItems="center"
              spacing={1.5}
              sx={{ minWidth: 220 }}
            >
              <CircularProgress size={36} thickness={4.5} aria-hidden="true" />
              <Typography fontWeight={700}>Loading the map…</Typography>
              <Typography variant="body2" color="text.secondary">
                Finding the shelves and stores.
              </Typography>
            </Stack>
          )}
        </Stack>
      )}

      <Menu
        open={mapMenu !== null}
        anchorEl={mapMenu}
        onClose={() => {
          setMapMenu(null);
        }}
      >
        {maps.map((map) => (
          <MenuItem
            key={map.id}
            selected={map.id === selectedMapId}
            onClick={() => {
              setMapMenu(null);
              if (map.id === selectedMapId || guardUnsaved()) return;
              setMapId(map.id);
              setPicked(null);
            }}
          >
            {map.id === selectedMapId && (
              <ListItemIcon>
                <CheckRounded fontSize="small" />
              </ListItemIcon>
            )}
            <Box sx={map.id === selectedMapId ? undefined : { pl: 4.5 }}>
              {map.name}
              <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                {map.code}
              </Typography>
            </Box>
          </MenuItem>
        ))}
        {canEdit && <Divider />}
        {canEdit && (
          <MenuItem
            onClick={() => {
              setMapMenu(null);
              setNewMapOpen(true);
            }}
          >
            Create a map
          </MenuItem>
        )}
      </Menu>

      <AddLocationDialog
        key={addOpen ? "add-open" : "add-closed"}
        open={addOpen}
        mapName={mapName}
        locations={locations}
        initialParentId={editor.selectedLocationId}
        saving={saving}
        onSubmit={addLocations}
        onClose={() => {
          setAddOpen(false);
        }}
      />
      <NewMapDialog
        key={newMapOpen ? "map-open" : "map-closed"}
        open={newMapOpen}
        takenCodes={maps.map((map) => map.code)}
        saving={creatingMap}
        onCreate={createMap}
        onClose={() => {
          setNewMapOpen(false);
        }}
      />
    </Box>
  );
}

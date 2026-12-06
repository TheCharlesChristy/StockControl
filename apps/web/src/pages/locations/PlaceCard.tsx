import ArchiveRounded from "@mui/icons-material/ArchiveRounded";
import ArrowDownwardRounded from "@mui/icons-material/ArrowDownwardRounded";
import ArrowUpwardRounded from "@mui/icons-material/ArrowUpwardRounded";
import CenterFocusStrongRounded from "@mui/icons-material/CenterFocusStrongRounded";
import ChevronRightRounded from "@mui/icons-material/ChevronRightRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import EditRounded from "@mui/icons-material/EditRounded";
import UnarchiveRounded from "@mui/icons-material/UnarchiveRounded";
import {
  Box,
  Button,
  ButtonBase,
  Chip,
  Collapse,
  IconButton,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { MapLocationView } from "@stockcontrol/contracts";
import { useRef, useState, type ReactElement } from "react";

import {
  formatQuantity,
  kindsOfItem,
  presentStock,
  type StockPresentation,
} from "./stock-presentation";

/** Height of the phone sheet while it only shows who and what, before it is pulled up. */
export const PEEK_HEIGHT_PIXELS = 184;
const SWIPE_DISTANCE_PIXELS = 24;
const ITEMS_SHOWN = 5;

interface PlaceCardProps {
  readonly location: MapLocationView;
  /** The places directly inside this one. */
  readonly inside: readonly MapLocationView[];
  readonly canEdit: boolean;
  /** A shape that has just been drawn opens ready to be named. */
  readonly startRenaming: boolean;
  readonly busy: boolean;
  readonly isDesktop: boolean;
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
  readonly onClose: () => void;
  readonly onZoomTo: () => void;
  readonly onSelect: (id: string) => void;
  readonly onEditOnMap: () => void;
  readonly onRename: (name: string) => void;
  readonly onToggleArchived: () => void;
  readonly onAliases: (aliases: readonly string[]) => void;
  readonly onReorder: (direction: "raise" | "lower") => void;
  readonly onRemove: () => void;
}

function StatusChip({ stock }: { readonly stock: StockPresentation }): ReactElement {
  return (
    <Chip
      size="small"
      label={stock.label}
      sx={{ bgcolor: stock.chipBackground, color: stock.chipColour, fontWeight: 700 }}
    />
  );
}

/**
 * What a place holds and what can be done with it. On a wide screen it is a card
 * down the left side; on a phone it is a sheet that starts small, so the map
 * stays in view, and is pulled up for the rest.
 */
export function PlaceCard(props: PlaceCardProps): ReactElement {
  const { location, isDesktop, expanded, onToggleExpanded } = props;
  const swipeStart = useRef<number | null>(null);

  const content = <PlaceDetails key={location.id} {...props} />;

  if (isDesktop) {
    return (
      <Paper
        component="section"
        elevation={3}
        aria-label={`${location.name} details`}
        sx={{
          position: "absolute",
          left: 12,
          top: 118,
          bottom: 12,
          width: 380,
          zIndex: 3,
          borderRadius: 3,
          overflow: "auto",
          p: 2,
        }}
      >
        {content}
      </Paper>
    );
  }

  return (
    <Paper
      component="section"
      elevation={8}
      aria-label={`${location.name} details`}
      sx={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 6,
        borderRadius: "16px 16px 0 0",
        height: expanded ? "auto" : PEEK_HEIGHT_PIXELS,
        maxHeight: expanded ? "78%" : PEEK_HEIGHT_PIXELS,
        overflow: expanded ? "auto" : "hidden",
        px: 2,
        pb: 2,
      }}
    >
      <ButtonBase
        aria-label={expanded ? "Show less" : "Show more"}
        aria-expanded={expanded}
        onClick={onToggleExpanded}
        onPointerDown={(event) => {
          swipeStart.current = event.clientY;
        }}
        onPointerUp={(event) => {
          const start = swipeStart.current;
          swipeStart.current = null;
          if (start === null) return;
          const travelled = event.clientY - start;
          /* A swipe settles the sheet one way or the other; the click that follows is then redundant. */
          if (travelled < -SWIPE_DISTANCE_PIXELS && !expanded) onToggleExpanded();
          if (travelled > SWIPE_DISTANCE_PIXELS && expanded) onToggleExpanded();
          if (Math.abs(travelled) > SWIPE_DISTANCE_PIXELS) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        sx={{
          display: "flex",
          width: "100%",
          height: 28,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Box sx={{ width: 44, height: 5, borderRadius: 3, bgcolor: "divider" }} />
      </ButtonBase>
      {content}
    </Paper>
  );
}

function PlaceDetails({
  location,
  inside,
  canEdit,
  startRenaming,
  busy,
  onClose,
  onZoomTo,
  onSelect,
  onEditOnMap,
  onRename,
  onToggleArchived,
  onAliases,
  onReorder,
  onRemove,
}: PlaceCardProps): ReactElement {
  const stock = presentStock(location.stock);
  const archived = location.status === "Archived";
  const [renaming, setRenaming] = useState(startRenaming);
  const [name, setName] = useState(location.name);
  const [showAll, setShowAll] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [aliases, setAliases] = useState(location.searchAliases.join(", "));

  const items = location.stock.items;
  const shown = showAll ? items : items.slice(0, ITEMS_SHOWN);
  const units = Number(formatQuantity(location.stock.quantity));
  const parentPath = location.path.split(" › ").slice(0, -1).join(" › ");
  const submitName = (): void => {
    const trimmed = name.trim();
    if (trimmed.length === 0) return;
    setRenaming(false);
    if (trimmed !== location.name) onRename(trimmed);
  };

  return (
    <>
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1}>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          {renaming ? (
            <Box
              component="form"
              onSubmit={(event) => {
                event.preventDefault();
                submitName();
              }}
            >
              <TextField
                autoFocus
                fullWidth
                size="small"
                label="Name"
                value={name}
                onFocus={(event) => {
                  event.target.select();
                }}
                onChange={(event) => {
                  setName(event.target.value);
                }}
              />
              <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                <Button
                  type="submit"
                  variant="contained"
                  size="small"
                  disabled={busy || name.trim() === ""}
                >
                  Save name
                </Button>
                <Button
                  size="small"
                  onClick={() => {
                    setName(location.name);
                    setRenaming(false);
                  }}
                >
                  Cancel
                </Button>
              </Stack>
            </Box>
          ) : (
            <>
              <Typography
                variant="h3"
                component="h2"
                sx={{ fontSize: "1.25rem", overflowWrap: "anywhere" }}
              >
                {location.name}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                {location.code === "" ? "Code made when saved" : location.code}
                {parentPath === "" ? "" : ` · inside ${parentPath}`}
              </Typography>
            </>
          )}
        </Box>
        <IconButton
          aria-label="Close details"
          onClick={onClose}
          sx={{ bgcolor: "action.hover", mt: -0.5 }}
        >
          <CloseRounded fontSize="small" />
        </IconButton>
      </Stack>

      <Stack
        direction="row"
        spacing={1}
        alignItems="center"
        flexWrap="wrap"
        useFlexGap
        sx={{ mt: 1.25 }}
      >
        <StatusChip stock={stock} />
        <Typography variant="body2" color="text.secondary">
          {kindsOfItem(items.length)} · {String(units)} {units === 1 ? "unit" : "units"}
        </Typography>
      </Stack>

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.25 }}>
        <Button
          size="small"
          variant="outlined"
          startIcon={<CenterFocusStrongRounded />}
          onClick={onZoomTo}
        >
          Zoom to here
        </Button>
        {canEdit && !archived && (
          <Button size="small" variant="outlined" startIcon={<EditRounded />} onClick={onEditOnMap}>
            Edit on map
          </Button>
        )}
      </Stack>

      <Typography
        variant="overline"
        color="text.secondary"
        component="h3"
        sx={{ display: "block", mt: 2 }}
      >
        What is here
      </Typography>
      {items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          Nothing is stored here at the moment.
        </Typography>
      ) : (
        <Box component="ul" aria-label="Items stored here" sx={{ listStyle: "none", m: 0, p: 0 }}>
          {shown.map((item) => (
            <Box
              component="li"
              key={item.name}
              sx={{
                display: "flex",
                justifyContent: "space-between",
                gap: 2,
                py: 1,
                borderBottom: 1,
                borderColor: "divider",
              }}
            >
              <span>{item.name}</span>
              <strong>{formatQuantity(item.quantity)}</strong>
            </Box>
          ))}
        </Box>
      )}
      {items.length > ITEMS_SHOWN && !showAll && (
        <Button
          size="small"
          onClick={() => {
            setShowAll(true);
          }}
          sx={{ mt: 0.5 }}
        >
          Show all {items.length}
        </Button>
      )}
      {items.length > 0 && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
          Includes anything inside this location.
        </Typography>
      )}

      {inside.length > 0 && (
        <>
          <Typography
            variant="overline"
            color="text.secondary"
            component="h3"
            sx={{ display: "block", mt: 2 }}
          >
            Inside
          </Typography>
          <Box component="ul" aria-label="Locations inside" sx={{ listStyle: "none", m: 0, p: 0 }}>
            {inside.map((child) => {
              const childStock = presentStock(child.stock);
              return (
                <Box component="li" key={child.id}>
                  <ButtonBase
                    onClick={() => {
                      onSelect(child.id);
                    }}
                    sx={{
                      display: "flex",
                      width: "100%",
                      minHeight: 48,
                      justifyContent: "space-between",
                      gap: 1,
                      textAlign: "left",
                      borderBottom: 1,
                      borderColor: "divider",
                    }}
                  >
                    <span>{child.name}</span>
                    <Stack direction="row" alignItems="center" spacing={0.5}>
                      <StatusChip stock={childStock} />
                      <ChevronRightRounded fontSize="small" color="action" />
                    </Stack>
                  </ButtonBase>
                </Box>
              );
            })}
          </Box>
        </>
      )}

      {canEdit && (
        <>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
            {!archived && (
              <Button
                size="small"
                variant="outlined"
                startIcon={<EditRounded />}
                onClick={() => {
                  setRenaming(true);
                }}
              >
                Rename
              </Button>
            )}
            <Button
              size="small"
              variant="outlined"
              color={archived ? "primary" : "error"}
              startIcon={archived ? <UnarchiveRounded /> : <ArchiveRounded />}
              disabled={busy}
              onClick={onToggleArchived}
            >
              {archived ? "Restore" : "Archive"}
            </Button>
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.75 }}>
            {archived
              ? "Archived locations are hidden from new stock moves. Restore it to use it again."
              : "Archive hides it from new stock moves. You can restore it later."}
          </Typography>

          <Button
            size="small"
            aria-expanded={moreOpen}
            onClick={() => {
              setMoreOpen((open) => !open);
            }}
            sx={{ mt: 1.5, px: 0 }}
          >
            {moreOpen ? "Fewer options" : "More options"}
          </Button>
          <Collapse in={moreOpen} unmountOnExit>
            <TextField
              fullWidth
              size="small"
              label="Other names people search for"
              helperText="Separate them with commas."
              value={aliases}
              onChange={(event) => {
                setAliases(event.target.value);
              }}
              sx={{ mt: 1 }}
            />
            <Button
              size="small"
              variant="outlined"
              disabled={busy}
              onClick={() => {
                onAliases(
                  aliases
                    .split(",")
                    .map((alias) => alias.trim())
                    .filter((alias) => alias.length > 0),
                );
              }}
              sx={{ mt: 1 }}
            >
              Save search names
            </Button>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
              <Button
                size="small"
                startIcon={<ArrowUpwardRounded />}
                onClick={() => {
                  onReorder("raise");
                }}
              >
                Raise
              </Button>
              <Button
                size="small"
                startIcon={<ArrowDownwardRounded />}
                onClick={() => {
                  onReorder("lower");
                }}
              >
                Lower
              </Button>
              <Button
                size="small"
                color="error"
                startIcon={<DeleteOutlineRounded />}
                onClick={onRemove}
              >
                Remove from map
              </Button>
            </Stack>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: "block", mt: 0.75 }}
            >
              Raise and Lower change which shape draws on top. Removing is saved with the other map
              changes; a location that has held stock is archived instead.
            </Typography>
          </Collapse>
        </>
      )}
    </>
  );
}

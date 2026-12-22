import CloseRounded from "@mui/icons-material/CloseRounded";
import Inventory2Rounded from "@mui/icons-material/Inventory2Rounded";
import PlaceRounded from "@mui/icons-material/PlaceRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import {
  Box,
  CircularProgress,
  IconButton,
  InputBase,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  Paper,
  Typography,
} from "@mui/material";
import type { ItemSummaryView, LocationSearchResult } from "@stockcontrol/contracts";
import type { ReactElement, ReactNode } from "react";

import { formatAmount } from "../../components/DataStates";
import { useClaimSearch } from "../../layout/PageChrome";

interface MapSearchProps {
  readonly query: string;
  readonly open: boolean;
  readonly searching: boolean;
  readonly locationResults: readonly LocationSearchResult[];
  readonly itemResults: readonly ItemSummaryView[];
  readonly onQueryChange: (value: string) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onPickLocation: (result: LocationSearchResult) => void;
  readonly onPickItem: (item: ItemSummaryView) => void;
  /** What sits under the box while it is not being searched: the map and item chips. */
  readonly children: ReactNode;
}

/** A search needs this many letters before it is worth a request. */
export const MIN_SEARCH_LENGTH = 2;

const sectionSx = {
  lineHeight: "28px",
  fontWeight: 800,
  fontSize: "0.7rem",
  letterSpacing: "0.06em",
};

/**
 * The search box floating over the map, like the one on a map app: it finds a
 * place or an item, and choosing either takes the map there. An item shows
 * every shelf that holds it, which is the question people actually bring here.
 */
export function MapSearch({
  query,
  open,
  searching,
  locationResults,
  itemResults,
  onQueryChange,
  onOpenChange,
  onPickLocation,
  onPickItem,
  children,
}: MapSearchProps): ReactElement {
  useClaimSearch();
  const ready = query.trim().length >= MIN_SEARCH_LENGTH;
  const showResults = open && query.length > 0;
  const nothing = ready && !searching && locationResults.length === 0 && itemResults.length === 0;

  return (
    <Paper
      elevation={3}
      sx={{
        position: "absolute",
        left: 12,
        top: 12,
        zIndex: 4,
        width: { xs: "calc(100% - 80px)", md: 380 },
        maxWidth: 380,
        borderRadius: 3,
        overflow: "hidden",
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, pl: 1.75, pr: 0.5, minHeight: 48 }}>
        <SearchRounded color="action" fontSize="small" />
        <InputBase
          fullWidth
          value={query}
          placeholder="Search locations and items"
          data-help-target="locations-search"
          inputProps={{ "aria-label": "Search locations and items", autoComplete: "off" }}
          onFocus={() => {
            onOpenChange(true);
          }}
          onChange={(event) => {
            onQueryChange(event.target.value);
            onOpenChange(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              onOpenChange(false);
              event.currentTarget.querySelector("input")?.blur();
            }
          }}
          sx={{ fontSize: "1rem", py: 0.5 }}
        />
        {searching && <CircularProgress size={18} aria-label="Searching" />}
        {query.length > 0 && (
          <IconButton
            size="small"
            aria-label="Clear search"
            onClick={() => {
              onQueryChange("");
              onOpenChange(false);
            }}
            sx={{ width: 40, height: 40 }}
          >
            <CloseRounded fontSize="small" />
          </IconButton>
        )}
      </Box>
      {showResults ? (
        <Box
          sx={{
            borderTop: 1,
            borderColor: "divider",
            maxHeight: "min(52vh, 360px)",
            overflow: "auto",
          }}
        >
          {!ready && (
            <Typography variant="body2" color="text.secondary" sx={{ p: 1.75 }}>
              Keep typing…
            </Typography>
          )}
          {locationResults.length > 0 && (
            <List
              dense
              disablePadding
              aria-label="Matching locations"
              subheader={
                <ListSubheader disableSticky sx={sectionSx}>
                  Locations
                </ListSubheader>
              }
            >
              {locationResults.map((result) => (
                <ListItemButton
                  key={result.id}
                  onClick={() => {
                    onPickLocation(result);
                  }}
                  sx={{ minHeight: 52 }}
                >
                  <ListItemIcon sx={{ minWidth: 36 }}>
                    <PlaceRounded fontSize="small" />
                  </ListItemIcon>
                  <ListItemText
                    primary={result.name}
                    secondary={result.path === "" ? result.code : `${result.code} · ${result.path}`}
                    slotProps={{ primary: { fontWeight: 700 }, secondary: { noWrap: true } }}
                  />
                </ListItemButton>
              ))}
            </List>
          )}
          {itemResults.length > 0 && (
            <List
              dense
              disablePadding
              aria-label="Matching items"
              subheader={
                <ListSubheader disableSticky sx={sectionSx}>
                  Items
                </ListSubheader>
              }
            >
              {itemResults.map((item) => (
                <ListItemButton
                  key={item.id}
                  onClick={() => {
                    onPickItem(item);
                  }}
                  sx={{ minHeight: 52 }}
                >
                  <ListItemIcon sx={{ minWidth: 36 }}>
                    <Inventory2Rounded fontSize="small" />
                  </ListItemIcon>
                  <ListItemText
                    primary={item.name}
                    secondary={`${item.reference} · ${formatAmount(item.inStores, item.unit)} in the stores`}
                    slotProps={{ primary: { fontWeight: 700 }, secondary: { noWrap: true } }}
                  />
                </ListItemButton>
              ))}
            </List>
          )}
          {nothing && (
            <Typography variant="body2" color="text.secondary" sx={{ p: 1.75 }}>
              Nothing matches “{query.trim()}”.
            </Typography>
          )}
        </Box>
      ) : (
        children
      )}
    </Paper>
  );
}

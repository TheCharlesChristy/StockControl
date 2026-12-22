import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import type { ItemDetailView, MapView } from "@stockcontrol/contracts";
import { useMemo, type ReactElement } from "react";

import { formatAmount } from "../components/DataStates";
import { ItemAvatar } from "../components/ItemAvatar";
import { ShelfLabel } from "../components/ShelfLabel";
import { colours } from "../theme";
import { StoreDrawing, wholeMap } from "./item/ShelfPlan";

interface ItemLocationDialogProps {
  readonly item: ItemDetailView;
  readonly maps: readonly MapView[];
  readonly onClose: () => void;
}

function MapPreview({
  map,
  locationIds,
  balanceByLocationId,
  item,
}: {
  readonly map: MapView;
  readonly locationIds: ReadonlySet<string>;
  readonly balanceByLocationId: ReadonlyMap<string, ItemDetailView["balances"][number]>;
  readonly item: ItemDetailView;
}): ReactElement {
  const mapLocations = map.locations.filter((location) => locationIds.has(location.id));

  return (
    <Paper variant="outlined" sx={{ overflow: "hidden" }}>
      <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ p: 2 }}>
        <Box>
          <Typography variant="h3" component="h3">
            {map.name}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {map.code}
          </Typography>
        </Box>
      </Stack>
      <Divider />
      <Box sx={{ p: { xs: 1.5, sm: 2.5 }, bgcolor: colours.wash }}>
        <StoreDrawing
          map={map}
          item={item}
          view={wholeMap(map.locations)}
          label={`${map.name} showing where ${mapLocations.length === 1 ? "the item is" : "the item is stored"}`}
        />
        <Stack spacing={0.75} sx={{ mt: 1.5 }}>
          {mapLocations.map((location) => {
            const balance = balanceByLocationId.get(location.id);
            return (
              <Stack
                key={location.id}
                direction="row"
                justifyContent="space-between"
                alignItems="center"
                spacing={1}
                sx={{ px: 1, py: 0.5, borderRadius: 1, bgcolor: colours.wash }}
              >
                <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 1 }}>
                  <ShelfLabel code={location.code} />
                  <Typography variant="caption" color="text.secondary">
                    {location.name}
                  </Typography>
                </Box>
                <Typography variant="body2" fontWeight={700}>
                  {balance === undefined ? "—" : formatAmount(balance.quantity, item.unit)}
                </Typography>
              </Stack>
            );
          })}
        </Stack>
      </Box>
    </Paper>
  );
}

export function ItemLocationDialog({ item, maps, onClose }: ItemLocationDialogProps): ReactElement {
  const balanceByLocationId = useMemo(
    () => new Map(item.balances.map((balance) => [balance.locationId, balance] as const)),
    [item.balances],
  );
  const mappedLocationIds = useMemo(
    () => new Set(maps.flatMap((map) => map.locations.map((location) => location.id))),
    [maps],
  );
  const mapsWithItemLocations = maps.filter((map) =>
    map.locations.some((location) => balanceByLocationId.has(location.id)),
  );
  const unmappedBalances = item.balances.filter(
    (balance) => !mappedLocationIds.has(balance.locationId),
  );

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md" aria-labelledby="item-location-title">
      <DialogTitle id="item-location-title" sx={{ pb: 1 }}>
        <Stack direction="row" spacing={1} alignItems="center">
          <ItemAvatar name={item.name} photoUrl={item.coverPhotoUrl} size={32} />
          <Box>Where is {item.name}?</Box>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography color="text.secondary">The blue shelves hold it.</Typography>
          {mapsWithItemLocations.map((map) => (
            <MapPreview
              key={map.id}
              map={map}
              locationIds={
                new Set(
                  map.locations
                    .filter((location) => balanceByLocationId.has(location.id))
                    .map((location) => location.id),
                )
              }
              balanceByLocationId={balanceByLocationId}
              item={item}
            />
          ))}
        </Stack>
        {unmappedBalances.length > 0 && (
          <Box sx={{ mt: 2 }}>
            <Typography variant="h3" component="h3" sx={{ mb: 1 }}>
              Other locations
            </Typography>
            <Stack spacing={0.5}>
              {unmappedBalances.map((balance) => (
                <Stack key={balance.locationId} direction="row" justifyContent="space-between">
                  <Typography>
                    <ShelfLabel code={balance.locationCode} /> {balance.locationName}
                  </Typography>
                  <Typography fontWeight={700}>
                    {formatAmount(balance.quantity, item.unit)}
                  </Typography>
                </Stack>
              ))}
            </Stack>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

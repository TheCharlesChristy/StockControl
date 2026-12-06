import AddRounded from "@mui/icons-material/AddRounded";
import RemoveRounded from "@mui/icons-material/RemoveRounded";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { MapLocationView } from "@stockcontrol/contracts";
import { useMemo, useState, type FormEvent, type ReactElement } from "react";

export const MAX_NEW_LOCATIONS = 20;
const TOP_LEVEL = "";

/** "Shelf" three times is Shelf 1, Shelf 2, Shelf 3; once, it is just Shelf. */
export const namesFor = (name: string, count: number): readonly string[] => {
  const trimmed = name.trim();
  if (trimmed === "") return [];
  return count === 1
    ? [trimmed]
    : Array.from({ length: count }, (_, index) => `${trimmed} ${String(index + 1)}`);
};

export interface NewLocationRequest {
  readonly names: readonly string[];
  readonly parentId: string | null;
}

interface AddLocationDialogProps {
  readonly open: boolean;
  readonly mapName: string;
  readonly locations: readonly MapLocationView[];
  /** Where it lands unless changed: the place being looked at. */
  readonly initialParentId: string | null;
  readonly saving: boolean;
  readonly onSubmit: (request: NewLocationRequest) => void;
  readonly onClose: () => void;
}

/**
 * Adding a location needs a name and nothing else. Where it sits on the map is
 * worked out for it (see `placeNewLocations`), and its code is made when saved.
 */
export function AddLocationDialog({
  open,
  mapName,
  locations,
  initialParentId,
  saving,
  onSubmit,
  onClose,
}: AddLocationDialogProps): ReactElement {
  /* Mounted fresh each time it opens, so it never shows the last use's answers. */
  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="xs"
      aria-labelledby="add-location-title"
    >
      <AddLocationForm
        mapName={mapName}
        locations={locations}
        initialParentId={initialParentId}
        saving={saving}
        onSubmit={onSubmit}
        onClose={onClose}
      />
    </Dialog>
  );
}

function AddLocationForm({
  mapName,
  locations,
  initialParentId,
  saving,
  onSubmit,
  onClose,
}: Omit<AddLocationDialogProps, "open">): ReactElement {
  const [name, setName] = useState("");
  const [count, setCount] = useState(1);
  const choices = useMemo(
    () =>
      locations
        .filter((location) => location.status === "Active")
        .sort((left, right) => left.path.localeCompare(right.path, "en-GB")),
    [locations],
  );
  const [parentId, setParentId] = useState(
    initialParentId !== null && choices.some((choice) => choice.id === initialParentId)
      ? initialParentId
      : TOP_LEVEL,
  );
  const names = namesFor(name, count);
  const preview =
    names.length > 3
      ? `${names.slice(0, 2).join(", ")}, … ${names.at(-1) ?? ""}`
      : names.join(", ");

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (names.length === 0 || saving) return;
    onSubmit({ names, parentId: parentId === TOP_LEVEL ? null : parentId });
  };

  return (
    <form onSubmit={submit}>
      <DialogTitle id="add-location-title">Add a location</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField
            autoFocus
            fullWidth
            label="Name"
            placeholder="For example Shelf, Van 2 or Bin"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          <TextField
            select
            fullWidth
            label="Inside"
            value={parentId}
            onChange={(event) => {
              setParentId(event.target.value);
            }}
          >
            <MenuItem value={TOP_LEVEL}>Top level of {mapName}</MenuItem>
            {choices.map((choice) => (
              <MenuItem key={choice.id} value={choice.id}>
                {choice.path}
              </MenuItem>
            ))}
          </TextField>
          <Box>
            <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }} id="add-location-count">
              How many?
            </Typography>
            <Stack
              direction="row"
              alignItems="center"
              spacing={1.5}
              aria-labelledby="add-location-count"
              role="group"
            >
              <IconButton
                aria-label="Fewer"
                disabled={count <= 1}
                onClick={() => {
                  setCount((current) => Math.max(1, current - 1));
                }}
                sx={{ border: 1, borderColor: "divider", borderRadius: 2, width: 44, height: 44 }}
              >
                <RemoveRounded />
              </IconButton>
              <Typography
                component="output"
                aria-live="polite"
                sx={{ minWidth: 32, textAlign: "center", fontWeight: 800, fontSize: "1.2rem" }}
              >
                {count}
              </Typography>
              <IconButton
                aria-label="More"
                disabled={count >= MAX_NEW_LOCATIONS}
                onClick={() => {
                  setCount((current) => Math.min(MAX_NEW_LOCATIONS, current + 1));
                }}
                sx={{ border: 1, borderColor: "divider", borderRadius: 2, width: 44, height: 44 }}
              >
                <AddRounded />
              </IconButton>
            </Stack>
            {count > 1 && (
              <Typography variant="caption" color="text.secondary">
                Numbered for you.
              </Typography>
            )}
          </Box>
          <Box sx={{ bgcolor: "action.hover", borderRadius: 2, px: 1.5, py: 1 }}>
            <Typography variant="body2">
              {preview === "" ? (
                ""
              ) : (
                <>
                  Will add: <strong>{preview}</strong>
                  <br />
                </>
              )}
              It goes in the next free spot and gets a code automatically. You can move or resize it
              on the map afterwards.
            </Typography>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" variant="contained" disabled={names.length === 0 || saving}>
          {saving ? "Adding…" : count > 1 ? `Add ${String(count)} locations` : "Add location"}
        </Button>
      </DialogActions>
    </form>
  );
}

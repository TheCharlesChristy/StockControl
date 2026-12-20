import CloseRounded from "@mui/icons-material/CloseRounded";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import type { ItemSummaryView, VanDetailView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";

import type { ApiError } from "../../api/ApiClient";
import { useApi, useResource } from "../../api/ApiContext";
import { asApiError } from "../../api/as-api-error";
import { formatQuantity } from "../../components/DataStates";
import { decimalInputSlotProps, decimalText } from "../../components/decimal-input";
import { useDebouncedValue } from "../../hooks/use-debounced-value";

interface LevelRow {
  readonly itemId: string;
  readonly name: string;
  readonly reference: string;
  readonly unit: string;
  readonly level: string;
}

interface VanLevelsDialogProps {
  readonly van: VanDetailView;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}

/** What the van should usually hold, edited as one list and saved in one go. */
export function VanLevelsDialog({ van, onClose, onSaved }: VanLevelsDialogProps): ReactElement {
  const api = useApi();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));
  const [rows, setRows] = useState<readonly LevelRow[]>(
    van.lines
      .filter((line) => line.level !== null)
      .map((line) => ({
        itemId: line.itemId,
        name: line.itemName,
        reference: line.itemReference,
        unit: line.unit,
        level: formatQuantity(line.level ?? ""),
      })),
  );
  const [search, setSearch] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);

  const settled = useDebouncedValue(search.trim(), 250);
  const ready = settled.length >= 2;
  const loadMatches = useCallback(
    async (signal: AbortSignal): Promise<readonly ItemSummaryView[]> =>
      ready
        ? (await api.listItems({ search: settled, limit: 8 }, signal)).rows.filter(
            (row) => row.isActive,
          )
        : [],
    [api, settled, ready],
  );
  const lookup = useResource(loadMatches);
  const taken = new Set(rows.map((row) => row.itemId));
  const matches =
    search.trim().length >= 2 ? (lookup.data ?? []).filter((m) => !taken.has(m.id)) : [];

  const save = (): void => {
    setSaving(true);
    setError(null);

    void api
      .setVanLevels(
        van.id,
        rows.map((row) => ({ itemId: row.itemId, level: row.level.replace(",", ".") })),
      )
      .then(onSaved)
      .catch((caught: unknown) => setError(asApiError(caught)))
      .finally(() => setSaving(false));
  };

  return (
    <Dialog
      open
      onClose={saving ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      fullScreen={fullScreen}
    >
      <DialogTitle>Usual levels for {van.name}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography color="text.secondary">
            How much of each part this van should usually hold. The gap to these numbers is what the
            engineer asks to have topped up. Leave a level empty to take the part off the list.
          </Typography>
          {error !== null && (
            <Alert severity="error" role="alert">
              {error.message}
            </Alert>
          )}
          {rows.map((row) => (
            <Stack key={row.itemId} direction="row" spacing={1.5} alignItems="center">
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography noWrap sx={{ fontWeight: 700 }}>
                  {row.name}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {row.reference}
                </Typography>
              </Box>
              <TextField
                size="small"
                label={`Level (${row.unit})`}
                value={row.level}
                onChange={(event) =>
                  setRows((current) =>
                    current.map((candidate) =>
                      candidate.itemId === row.itemId
                        ? { ...candidate, level: decimalText(event.target.value) }
                        : candidate,
                    ),
                  )
                }
                slotProps={{
                  htmlInput: {
                    ...decimalInputSlotProps.htmlInput,
                    "aria-label": `Usual level of ${row.name}`,
                  },
                }}
                sx={{ width: 112 }}
              />
              <IconButton
                aria-label={`Remove ${row.name}`}
                onClick={() => setRows((current) => current.filter((c) => c.itemId !== row.itemId))}
              >
                <CloseRounded fontSize="small" />
              </IconButton>
            </Stack>
          ))}
          <Autocomplete
            options={matches}
            loading={search.trim().length >= 2 && lookup.status === "loading"}
            inputValue={search}
            onInputChange={(_event, value, reason) => {
              if (reason !== "reset") setSearch(value);
            }}
            value={null}
            onChange={(_event, picked) => {
              if (picked !== null) {
                setRows((current) => [
                  ...current,
                  {
                    itemId: picked.id,
                    name: picked.name,
                    reference: picked.reference,
                    unit: picked.unit,
                    level: "1",
                  },
                ]);
                setSearch("");
              }
            }}
            filterOptions={(options) => options}
            getOptionLabel={(option) => `${option.reference} — ${option.name}`}
            noOptionsText={
              search.trim().length < 2 ? "Type a name, code or part number" : "No parts match"
            }
            renderInput={(params) => <TextField {...params} label="Add a part" size="small" />}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} disabled={saving}>
          {saving ? "Saving…" : "Save levels"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

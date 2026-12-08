import {
  Alert,
  Autocomplete,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
} from "@mui/material";
import type { ItemSummaryView } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";

import { useApi, useResource } from "../../api/ApiContext";
import { useDebouncedValue } from "../../hooks/use-debounced-value";

const PAGE = 8;

/**
 * Find a part that is on the shelf but was not on the list, by name, reference,
 * part number or the number under its barcode. It is added to the count once a
 * quantity is saved for it.
 */
export function AddPartDialog({
  onClose,
  onPicked,
}: {
  readonly onClose: () => void;
  readonly onPicked: (item: ItemSummaryView) => void;
}): ReactElement {
  const api = useApi();
  const [text, setText] = useState("");
  const searched = useDebouncedValue(text.trim(), 250);
  const load = useCallback(
    (signal: AbortSignal) =>
      searched.length === 0
        ? Promise.resolve(undefined)
        : api.listItems({ search: searched, limit: PAGE }, signal),
    [api, searched],
  );
  const results = useResource(load);
  const options = results.data?.rows ?? [];

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Add a part that is not on the list</DialogTitle>
      <DialogContent>
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          Found something on the shelf the system did not expect? Search for it, then say how many
          there are.
        </Typography>
        <Autocomplete
          options={options}
          value={null}
          inputValue={text}
          onInputChange={(_, next, reason) => {
            if (reason === "input") setText(next);
          }}
          filterOptions={(all) => all}
          onChange={(_, item) => {
            if (item !== null) onPicked(item);
          }}
          getOptionLabel={(item) => `${item.name} (${item.reference})`}
          loading={results.status === "loading" || searched !== text.trim()}
          loadingText="Finding parts…"
          noOptionsText={
            searched.length === 0
              ? "Type a name, reference or barcode number."
              : `Nothing matches “${searched}”.`
          }
          renderInput={(params) => (
            <TextField {...params} autoFocus label="Find a part" placeholder="Start typing" />
          )}
        />
        {results.status === "error" && (
          <Alert severity="error" sx={{ mt: 2 }}>
            Parts could not be searched. Try again.
          </Alert>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ minHeight: 44 }}>
          Cancel
        </Button>
      </DialogActions>
    </Dialog>
  );
}

import { Alert, Button, Stack, Typography } from "@mui/material";
import type { ItemSuggestionResponse } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";

import { useApi } from "../../api/ApiContext";
import { AiPanel } from "./AiPanel";
import { useAiAction } from "./use-ai-action";

interface ItemTidyPanelProps {
  readonly itemId: string;
  readonly onApplied: () => void;
}

/**
 * Offers a cleaner name and unit for one item.
 *
 * Applying it is a separate, free button that edits the item the ordinary way,
 * so the change is in the audit trail under the person who chose it.
 */
export function ItemTidyPanel({ itemId, onApplied }: ItemTidyPanelProps): ReactElement {
  const api = useApi();
  const run = useCallback(() => api.aiSuggestItemTidy(itemId), [api, itemId]);
  const action = useAiAction<ItemSuggestionResponse>(run);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  const apply = (suggestion: ItemSuggestionResponse): void => {
    setApplying(true);
    setApplyError(null);
    api
      .updateItem(itemId, { name: suggestion.suggested.name, unit: suggestion.suggested.unit })
      .then(() => {
        action.clear();
        onApplied();
      })
      .catch((caught: unknown) => {
        setApplyError(caught instanceof Error ? caught.message : "The change could not be saved.");
      })
      .finally(() => {
        setApplying(false);
      });
  };

  return (
    <AiPanel
      title="Tidy this item's name"
      description="Suggests a clearer, consistent name and unit. Nothing changes until you choose to use the suggestion."
      sends="this item's name, unit and part number"
      buttonLabel="Suggest a tidier name"
      action={action}
      costOf={(result) => result.cost}
      renderResult={(result) => {
        const unchanged =
          result.suggested.name === result.current.name &&
          result.suggested.unit === result.current.unit;
        return unchanged ? (
          <Alert severity="success">This one already looks tidy.</Alert>
        ) : (
          <Stack spacing={1}>
            <Typography variant="body2">
              Now: {result.current.name} ({result.current.unit})
            </Typography>
            <Typography variant="body2">
              Suggested: <strong>{result.suggested.name}</strong> ({result.suggested.unit})
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {result.reason}
            </Typography>
            {applyError !== null && <Alert severity="error">{applyError}</Alert>}
            <div>
              <Button
                variant="outlined"
                disabled={applying}
                onClick={() => {
                  apply(result);
                }}
              >
                Use this suggestion
              </Button>
            </div>
          </Stack>
        );
      }}
    />
  );
}

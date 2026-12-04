import {
  Alert,
  Link,
  List,
  ListItem,
  ListItemText,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { MAX_AI_TEXT_CHARACTERS, type JobPartsResponse } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useApi } from "../../api/ApiContext";
import { formatQuantity } from "../DataStates";
import { AiPanel } from "./AiPanel";
import { useAiAction } from "./use-ai-action";

/**
 * Suggests what a job will need from the catalogue.
 *
 * The suggestion is advice on screen and nothing more: reserving stock stays
 * with the existing Reserve button, so a wrong guess costs a few pence of AI
 * credit and never a wrong commitment.
 */
export function JobPartsPanel({
  initialDescription,
}: {
  readonly initialDescription: string;
}): ReactElement {
  const api = useApi();
  const [description, setDescription] = useState(initialDescription);
  const run = useCallback(() => api.aiSuggestJobParts(description.trim()), [api, description]);
  const action = useAiAction<JobPartsResponse>(run);

  return (
    <AiPanel
      title="Suggest parts for this job"
      description="Describe the work and StockControl suggests items from your catalogue, with how many are free to use now. It does not reserve anything."
      sends="your description and the names of catalogue items"
      buttonLabel="Suggest parts"
      action={action}
      disabled={description.trim().length === 0}
      inputs={
        <TextField
          label="What is the job?"
          value={description}
          multiline
          minRows={2}
          onChange={(event) => {
            setDescription(event.target.value);
          }}
          slotProps={{ htmlInput: { maxLength: MAX_AI_TEXT_CHARACTERS } }}
        />
      }
      costOf={(result) => result.cost}
      renderResult={(result) => (
        <Stack spacing={1}>
          <Typography>{result.summary}</Typography>
          <List dense disablePadding>
            {result.parts.map((part) => (
              <ListItem key={part.itemId} disableGutters divider>
                <ListItemText
                  primary={
                    <>
                      {formatQuantity(String(part.quantity))} {part.unit} ×{" "}
                      <Link component={RouterLink} to={`/inventory/${part.itemId}`}>
                        {part.name}
                      </Link>
                    </>
                  }
                  secondary={`${part.reason} (${formatQuantity(String(part.availableQuantity))} ready to use)`}
                />
              </ListItem>
            ))}
          </List>
          {result.notInCatalogue.length > 0 && (
            <Alert severity="info">
              Not in your catalogue: {result.notInCatalogue.join(", ")}.
            </Alert>
          )}
        </Stack>
      )}
    />
  );
}

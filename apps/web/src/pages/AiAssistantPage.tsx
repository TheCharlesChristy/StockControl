import {
  Alert,
  Box,
  Button,
  Chip,
  Link,
  List,
  ListItem,
  ListItemText,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import {
  MAX_AI_IMAGES,
  MAX_AI_TEXT_CHARACTERS,
  type AiImageInput,
  type AskStockResponse,
  type DeliveryNoteScanResponse,
  type DuplicateFinderResponse,
  type ReorderResponse,
} from "@stockcontrol/contracts";
import { useCallback, useState, type ChangeEvent, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useApi } from "../api/ApiContext";
import { AiPanel } from "../components/ai/AiPanel";
import { prepareAiImage } from "../components/ai/ai-images";
import { useAiAction } from "../components/ai/use-ai-action";
import { PageHeader, formatQuantity } from "../components/DataStates";

function itemLink(itemId: string, label: string): ReactElement {
  return (
    <Link component={RouterLink} to={`/inventory/${itemId}`}>
      {label}
    </Link>
  );
}

function AskPanel(): ReactElement {
  const api = useApi();
  const [question, setQuestion] = useState("");
  const run = useCallback(() => api.aiAskStock(question.trim()), [api, question]);
  const action = useAiAction<AskStockResponse>(run);

  return (
    <AiPanel
      title="Ask your stock"
      description="Ask a plain question, such as “How many 22 mm elbows do we have across all the vans?”. It can only read your stock; it cannot change anything."
      sends="your question and the stock figures it needs to look up"
      buttonLabel="Ask"
      action={action}
      disabled={question.trim().length === 0}
      inputs={
        <TextField
          label="Your question"
          value={question}
          multiline
          minRows={2}
          onChange={(event) => {
            setQuestion(event.target.value);
          }}
          slotProps={{ htmlInput: { maxLength: MAX_AI_TEXT_CHARACTERS } }}
        />
      }
      costOf={(result) => result.cost}
      renderResult={(result) => (
        <Typography sx={{ whiteSpace: "pre-wrap" }}>{result.answer}</Typography>
      )}
    />
  );
}

function DeliveryNotePanel(): ReactElement {
  const api = useApi();
  const [images, setImages] = useState<readonly AiImageInput[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const run = useCallback(() => api.aiReadDeliveryNote(images), [api, images]);
  const action = useAiAction<DeliveryNoteScanResponse>(run);

  const choose = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(event.target.files ?? []).slice(0, MAX_AI_IMAGES);
    event.target.value = "";
    setFileError(null);
    action.clear();
    Promise.all(files.map(prepareAiImage))
      .then(setImages)
      .catch((caught: unknown) => {
        setImages([]);
        setFileError(caught instanceof Error ? caught.message : "Those photos could not be read.");
      });
  };

  return (
    <AiPanel
      title="Read a delivery note"
      description="Photograph a supplier's delivery note and StockControl lists what is on it and which catalogue item each line is. Nothing is booked in until you do it yourself from the item."
      sends={`${String(images.length)} photo${images.length === 1 ? "" : "s"} of the delivery note`}
      buttonLabel="Read the delivery note"
      action={action}
      disabled={images.length === 0}
      inputs={
        <Stack spacing={1}>
          <Box>
            <Button component="label" variant="outlined">
              {images.length === 0 ? "Choose photos" : "Choose different photos"}
              <input type="file" accept="image/*" multiple hidden onChange={choose} />
            </Button>
          </Box>
          <Typography variant="caption" color="text.secondary">
            Up to {MAX_AI_IMAGES} photos. They are shrunk on this device first.
            {images.length > 0 && ` ${String(images.length)} ready to send.`}
          </Typography>
          {fileError !== null && <Alert severity="error">{fileError}</Alert>}
        </Stack>
      }
      costOf={(result) => result.cost}
      renderResult={(result) => (
        <Stack spacing={1}>
          <Typography variant="subtitle2">
            {[result.supplier, result.reference].filter((part) => part !== null).join(" · ") ||
              "Supplier not read"}
          </Typography>
          {result.lines.length === 0 ? (
            <Alert severity="info">No lines could be read. Try a clearer, flatter photo.</Alert>
          ) : (
            <List dense disablePadding>
              {result.lines.map((line, index) => (
                <ListItem key={`${String(index)}-${line.description}`} disableGutters divider>
                  <ListItemText
                    primary={`${line.quantity === null ? "?" : formatQuantity(String(line.quantity))}${line.unit === null ? "" : ` ${line.unit}`} × ${line.description}`}
                    secondary={
                      line.match === null ? (
                        "Not found in the catalogue"
                      ) : (
                        <>
                          Looks like {itemLink(line.match.itemId, line.match.name)} (
                          {line.match.reference})
                        </>
                      )
                    }
                  />
                </ListItem>
              ))}
            </List>
          )}
          <Typography variant="caption" color="text.secondary">
            Check each line against the paper note, then book the stock in from the item&apos;s
            page.
          </Typography>
        </Stack>
      )}
    />
  );
}

const urgencyColours = { Now: "error", Soon: "warning", Watch: "default" } as const;

function ReorderPanel(): ReactElement {
  const api = useApi();
  const run = useCallback(() => api.aiSuggestReorders(), [api]);
  const action = useAiAction<ReorderResponse>(run);

  return (
    <AiPanel
      title="What should we reorder?"
      description="Looks at what is low and what has been used over the last 90 days, and suggests what to order and how much."
      sends="item names, stock levels and 90-day usage figures (no staff names)"
      buttonLabel="Suggest reorders"
      action={action}
      costOf={(result) => result.cost}
      renderResult={(result) => (
        <Stack spacing={1}>
          <Typography>{result.summary}</Typography>
          {result.suggestions.length === 0 ? (
            <Alert severity="success">Nothing looks like it needs ordering.</Alert>
          ) : (
            <List dense disablePadding>
              {result.suggestions.map((suggestion) => (
                <ListItem key={suggestion.itemId} disableGutters divider alignItems="flex-start">
                  <ListItemText
                    primary={
                      <Stack direction="row" spacing={1} alignItems="center" useFlexGap>
                        <Chip
                          size="small"
                          label={suggestion.urgency}
                          color={urgencyColours[suggestion.urgency]}
                        />
                        {itemLink(suggestion.itemId, suggestion.name)}
                        <Typography component="span" variant="body2">
                          order {formatQuantity(String(suggestion.suggestedQuantity))}{" "}
                          {suggestion.unit}
                        </Typography>
                      </Stack>
                    }
                    secondary={`${suggestion.reason} (${formatQuantity(String(suggestion.onHand))} on hand, ${formatQuantity(String(suggestion.usedLast90Days))} used in 90 days)`}
                  />
                </ListItem>
              ))}
            </List>
          )}
        </Stack>
      )}
    />
  );
}

function DuplicatesPanel(): ReactElement {
  const api = useApi();
  const run = useCallback(() => api.aiFindDuplicates(), [api]);
  const action = useAiAction<DuplicateFinderResponse>(run);

  return (
    <AiPanel
      title="Find duplicate items"
      description="Spots catalogue entries that look like the same thing entered twice, so you can tidy them. It never merges or deletes anything."
      sends="the names, units and part numbers of recently used catalogue items"
      buttonLabel="Look for duplicates"
      action={action}
      costOf={(result) => result.cost}
      renderResult={(result) => (
        <Stack spacing={1}>
          <Typography variant="body2" color="text.secondary">
            Compared {result.itemsCompared} items.
          </Typography>
          {result.groups.length === 0 ? (
            <Alert severity="success">No likely duplicates found.</Alert>
          ) : (
            result.groups.map((group) => (
              <Box
                key={group.items.map((item) => item.itemId).join("-")}
                sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1.5 }}
              >
                <Typography variant="body2" sx={{ mb: 0.5 }}>
                  {group.reason}
                </Typography>
                {group.items.map((item) => (
                  <Typography key={item.itemId} variant="body2">
                    {itemLink(item.itemId, item.name)} ({item.reference}),{" "}
                    {formatQuantity(String(item.onHand))} {item.unit} on hand
                  </Typography>
                ))}
              </Box>
            ))
          )}
        </Stack>
      )}
    />
  );
}

const tabs = [
  { id: "ask", label: "Ask your stock", panel: AskPanel },
  { id: "delivery-note", label: "Delivery note", panel: DeliveryNotePanel },
  { id: "reorder", label: "Reorder", panel: ReorderPanel },
  { id: "duplicates", label: "Duplicates", panel: DuplicatesPanel },
] as const;

export function AiAssistantPage(): ReactElement {
  const [selected, setSelected] = useState<(typeof tabs)[number]["id"]>("ask");
  const Panel = (tabs.find((tab) => tab.id === selected) ?? tabs[0]).panel;

  return (
    <>
      <PageHeader
        eyebrow="AI assistant"
        title="AI tools"
        description="Each tool only runs when you press its button, and tells you what it sends and roughly what it cost. Nothing here changes your stock."
      />
      <Tabs
        value={selected}
        onChange={(_event, value: (typeof tabs)[number]["id"]) => {
          setSelected(value);
        }}
        variant="scrollable"
        allowScrollButtonsMobile
        aria-label="AI tools"
        sx={{ mb: 2 }}
      >
        {tabs.map((tab) => (
          <Tab key={tab.id} value={tab.id} label={tab.label} />
        ))}
      </Tabs>
      <Panel />
    </>
  );
}

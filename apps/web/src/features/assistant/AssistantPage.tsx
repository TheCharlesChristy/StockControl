import AddRounded from "@mui/icons-material/AddRounded";
import AddPhotoAlternateRounded from "@mui/icons-material/AddPhotoAlternateRounded";
import AutoAwesomeRounded from "@mui/icons-material/AutoAwesomeRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import SendRounded from "@mui/icons-material/SendRounded";
import StopRounded from "@mui/icons-material/StopRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  IconButton,
  List,
  ListItemButton,
  ListItemText,
  ListSubheader,
  Paper,
  Skeleton,
  Stack,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import {
  MAX_AI_IMAGES,
  MAX_ASSISTANT_MESSAGE_CHARACTERS,
  type AiImageInput,
  type AiStatusResponse,
} from "@stockcontrol/contracts";
import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactElement,
} from "react";

import { Link as RouterLink, useNavigate, useSearchParams } from "react-router-dom";

import { useAuth } from "../../auth/AuthContext";
import { useCapability } from "../../auth/useCapability";
import { offerCaptureHandoff } from "../stock-capture/handoff";
import { useApi, useResource } from "../../api/ApiContext";
import { prepareAiImage } from "../../components/ai/ai-images";
import { SwitcherBar, SwitcherSheet } from "../../components/SwitcherBar";
import { ActionCard } from "./ActionCard";
import { costText, formatUsd } from "./cost";
import { Markdown } from "./Markdown";
import { StepList } from "./StepList";
import { useAssistant, type FailedSend, type ThreadMessage } from "./use-assistant";

const SUGGESTIONS = [
  "What is in the inventory?",
  "What are we running low on?",
  "What should I reorder?",
  "What was delivered this week?",
] as const;

interface PendingPhoto {
  readonly image: AiImageInput;
  readonly previewUrl: string;
}

function StatusLine({ status }: { readonly status: AiStatusResponse }): ReactElement {
  return (
    <Typography variant="caption" color="text.secondary">
      {status.model} at {status.providerHost}. This month: {formatUsd(status.monthSpendUsd)}
      {status.monthlyLimitUsd === null ? "" : ` of ${formatUsd(status.monthlyLimitUsd)}`}.
    </Typography>
  );
}

function Bubble({
  message,
  deciding,
  onDecide,
  onPhotoReceipt,
  previousHadPhotos,
  canReceivePhotos,
}: {
  readonly message: ThreadMessage;
  readonly deciding: ReadonlySet<string>;
  readonly canReceivePhotos: boolean;
  readonly previousHadPhotos: boolean;
  readonly onPhotoReceipt: (message: ThreadMessage) => void;
  readonly onDecide: (actionId: string, decision: "confirm" | "cancel") => void;
}): ReactElement {
  const items = Array.from(
    new Map(
      message.steps.flatMap((step) => step.items ?? []).map((item) => [item.id, item]),
    ).values(),
  ).slice(0, 5);

  if (message.role === "user") {
    return (
      <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
        <Paper
          elevation={0}
          sx={{
            px: 2,
            py: 1.25,
            maxWidth: { xs: "92%", md: "75%" },
            bgcolor: "primary.main",
            color: "primary.contrastText",
            borderRadius: 3,
            borderBottomRightRadius: 6,
          }}
        >
          <Typography sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {message.text}
          </Typography>
          {message.imageCount > 0 && (
            <Typography variant="caption" sx={{ opacity: 0.85 }}>
              {message.imageCount === 1
                ? "1 photo attached"
                : `${String(message.imageCount)} photos attached`}
            </Typography>
          )}
        </Paper>
      </Box>
    );
  }

  const waiting =
    message.streaming === true && message.text.length === 0 && message.steps.length === 0;
  return (
    <Stack direction="row" spacing={1.5} alignItems="flex-start">
      <Box
        aria-hidden
        sx={{
          mt: 0.25,
          width: 30,
          height: 30,
          flexShrink: 0,
          borderRadius: "50%",
          bgcolor: "primary.main",
          color: "primary.contrastText",
          display: "grid",
          placeItems: "center",
        }}
      >
        <AutoAwesomeRounded sx={{ fontSize: 17 }} />
      </Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <StepList steps={message.steps} />
        {waiting && (
          <Typography color="text.secondary" role="status">
            Thinking…
          </Typography>
        )}
        {message.text.length > 0 && <Markdown text={message.text} />}
        {message.streaming === true && message.text.length > 0 && (
          <Typography component="span" color="text.secondary" aria-hidden>
            ▍
          </Typography>
        )}
        {message.actions.length > 0 && (
          <Stack spacing={1.25} sx={{ mt: 1.25 }}>
            {message.actions.map((action) => (
              <ActionCard
                key={action.id}
                action={action}
                working={deciding.has(action.id)}
                onDecide={(decision) => {
                  onDecide(action.id, decision);
                }}
              />
            ))}
          </Stack>
        )}
        {items.length > 0 && (
          <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} sx={{ mt: 1 }}>
            {items.map((item) => (
              <Button
                key={item.id}
                size="small"
                variant="outlined"
                component={RouterLink}
                to={`/inventory/${encodeURIComponent(item.id)}`}
              >
                Open item · {item.reference}
              </Button>
            ))}
          </Stack>
        )}
        {canReceivePhotos &&
          previousHadPhotos &&
          message.streaming !== true &&
          (message.liveImages !== undefined && message.liveImages.length > 0 ? (
            <Button
              sx={{ mt: 1 }}
              size="small"
              variant="outlined"
              onClick={() => onPhotoReceipt(message)}
            >
              Start photo receipt
            </Button>
          ) : (
            <Typography variant="caption" display="block" sx={{ mt: 1 }} color="text.secondary">
              This chat no longer has the photo. Attach it again to start a photo receipt.
            </Typography>
          ))}
        {message.cost !== null && message.streaming !== true && (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.75 }}>
            {costText(message.cost)}
          </Typography>
        )}
      </Box>
    </Stack>
  );
}

function HistoryList({
  chat,
  onPicked,
}: {
  readonly chat: ReturnType<typeof useAssistant>;
  readonly onPicked?: () => void;
}): ReactElement {
  const [confirming, setConfirming] = useState<string | undefined>(undefined);
  return (
    <Stack sx={{ height: "100%", minHeight: 0 }}>
      <Box sx={{ p: 1.5 }}>
        <Button
          fullWidth
          variant="contained"
          startIcon={<AddRounded />}
          onClick={() => {
            chat.startNew();
            onPicked?.();
          }}
        >
          New chat
        </Button>
      </Box>
      <List dense sx={{ flex: 1, overflowY: "auto", px: 1 }} aria-label="Your chats">
        {chat.conversations.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, py: 1 }}>
            Your chats will appear here. They are private to you and removed after 90 days.
          </Typography>
        )}
        {chat.conversations.map((conversation, index) => (
          <Fragment key={conversation.id}>
            {(index === 0 ||
              isToday(conversation.updatedAt) !==
                isToday(chat.conversations[index - 1]?.updatedAt ?? conversation.updatedAt)) && (
              <ListSubheader
                component="li"
                disableSticky
                sx={{ lineHeight: 2.4, bgcolor: "transparent" }}
              >
                {isToday(conversation.updatedAt) ? "Today" : "Earlier"}
              </ListSubheader>
            )}
            <ListItemButton
              selected={conversation.id === chat.conversationId}
              onClick={() => {
                chat.open(conversation.id);
                onPicked?.();
              }}
              sx={{ borderRadius: 1.5, pr: 0.5 }}
            >
              <ListItemText
                primary={conversation.title}
                slotProps={{ primary: { noWrap: true } }}
                secondary={new Date(conversation.updatedAt).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "short",
                })}
              />
              {confirming === conversation.id ? (
                <Button
                  size="small"
                  color="error"
                  onClick={(event) => {
                    event.stopPropagation();
                    setConfirming(undefined);
                    void chat.remove(conversation.id);
                  }}
                  onBlur={() => {
                    setConfirming(undefined);
                  }}
                >
                  Delete?
                </Button>
              ) : (
                <Tooltip title="Delete this chat">
                  <IconButton
                    size="small"
                    aria-label={`Delete chat: ${conversation.title}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setConfirming(conversation.id);
                    }}
                  >
                    <DeleteOutlineRounded fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
            </ListItemButton>
          </Fragment>
        ))}
      </List>
    </Stack>
  );
}

const isToday = (iso: string): boolean =>
  new Date(iso).toDateString() === new Date().toDateString();

export function AssistantPage(): ReactElement {
  const api = useApi();
  const { features } = useAuth();
  const canManageStock = useCapability("manageStock");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const returnConversation = params.get("chat");
  const loadStatus = useCallback((signal: AbortSignal) => api.aiStatus(signal), [api]);
  const status = useResource(loadStatus);
  const reloadStatus = status.reload;
  const [draft, setDraft] = useState("");
  const [photos, setPhotos] = useState<readonly PendingPhoto[]>([]);
  // Hand back what was typed when a message was refused before it began.
  const restoreDraft = useCallback((failed: FailedSend): void => {
    setDraft(failed.text);
    setPhotos(
      failed.images.map((image) => ({
        image,
        previewUrl: `data:${image.mediaType};base64,${image.base64}`,
      })),
    );
  }, []);
  const chat = useAssistant(reloadStatus, restoreDraft);
  const openChat = chat.open;
  useEffect(() => {
    if (returnConversation !== null) openChat(returnConversation);
  }, [openChat, returnConversation]);

  const startPhotoReceipt = (message: ThreadMessage): void => {
    const images = message.liveImages;
    if (images === undefined || images.length === 0) return;
    const photos = images.map((image, index) => {
      const bytes = Uint8Array.from(atob(image.base64), (character) => character.charCodeAt(0));
      const file = new File([bytes], `assistant-photo-${String(index + 1)}`, {
        type: image.mediaType,
      });
      return {
        ordinal: index + 1,
        file,
        previewUrl: URL.createObjectURL(file),
        sourceType: file.type,
        localCodes: [],
      };
    });
    const suggested = [...message.steps]
      .reverse()
      .find((step) => step.photoSuggestion !== undefined)?.photoSuggestion;
    const matches = Array.from(
      new Map(
        message.steps.flatMap((step) => step.items ?? []).map((item) => [item.id, item]),
      ).values(),
    );
    // A single catalogue match is offered by name for the user to select.
    const match = matches.length === 1 ? matches[0] : undefined;
    offerCaptureHandoff({
      photos,
      ...suggested,
      ...(match === undefined ? {} : { item: match }),
      ...(chat.conversationId === undefined ? {} : { conversationId: chat.conversationId }),
    });
    void navigate("/stock-capture");
  };

  const [photoError, setPhotoError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("md"));
  const currentChat = chat.conversations.find(
    (conversation) => conversation.id === chat.conversationId,
  );
  const bottom = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  const info = status.data;
  const unavailable =
    info === undefined
      ? "loading"
      : !info.enabled
        ? "off"
        : info.limitReached
          ? "limit"
          : undefined;

  useEffect(() => {
    if (pinned.current) bottom.current?.scrollIntoView({ block: "end" });
  }, [chat.messages]);

  const submit = (): void => {
    const text = draft.trim();
    if (chat.busy || unavailable !== undefined || (text.length === 0 && photos.length === 0))
      return;
    pinned.current = true;
    chat.send(
      text,
      photos.map((photo) => photo.image),
    );
    setDraft("");
    setPhotos([]);
    setPhotoError(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  const choosePhotos = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(event.target.files ?? []).slice(0, MAX_AI_IMAGES - photos.length);
    event.target.value = "";
    setPhotoError(null);
    Promise.all(files.map(prepareAiImage))
      .then((images) => {
        setPhotos((existing) =>
          [
            ...existing,
            ...images.map((image) => ({
              image,
              previewUrl: `data:${image.mediaType};base64,${image.base64}`,
            })),
          ].slice(0, MAX_AI_IMAGES),
        );
      })
      .catch((caught: unknown) => {
        setPhotoError(caught instanceof Error ? caught.message : "Those photos could not be read.");
      });
  };

  const empty = chat.messages.length === 0 && !chat.loading;

  return (
    <Box sx={{ display: "flex", flex: 1, minHeight: 0, gap: 2 }}>
      <Paper
        variant="outlined"
        component="nav"
        aria-label="Chat history"
        sx={{ width: 280, flexShrink: 0, display: { xs: "none", md: "block" }, overflow: "hidden" }}
      >
        <HistoryList chat={chat} />
      </Paper>
      <Stack sx={{ flex: 1, minWidth: 0, minHeight: 0 }} spacing={1.5}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1.5}>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" variant="h2">
              Assistant
            </Typography>
            {info === undefined ? (
              <Skeleton width={260} />
            ) : info.enabled ? (
              <StatusLine status={info} />
            ) : null}
          </Box>
          {phone && (
            <Button
              variant="contained"
              startIcon={<AddRounded />}
              onClick={chat.startNew}
              sx={{ minHeight: 44, flex: "none" }}
            >
              New chat
            </Button>
          )}
        </Stack>
        {phone && (
          <>
            <SwitcherBar
              kind="Chat"
              title={currentChat?.title ?? "New chat"}
              count={`Chats (${String(chat.conversations.length)})`}
              onOpen={() => {
                setHistoryOpen(true);
              }}
            />
            <SwitcherSheet
              open={historyOpen}
              title="Your chats"
              onClose={() => {
                setHistoryOpen(false);
              }}
            >
              <HistoryList
                chat={chat}
                onPicked={() => {
                  setHistoryOpen(false);
                }}
              />
            </SwitcherSheet>
          </>
        )}

        {unavailable === "off" && (
          <Alert severity="info">
            The assistant has not been set up yet. An administrator needs to add an AI provider
            first.
          </Alert>
        )}
        {unavailable === "limit" && (
          <Alert severity="warning">
            This month&apos;s AI spending limit has been reached, so the assistant is paused until
            next month or until an administrator raises the limit. Your chats are still here to
            read.
          </Alert>
        )}

        <Paper
          variant="outlined"
          sx={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          <Box
            ref={scroller}
            role="log"
            aria-live="polite"
            aria-label="Conversation"
            onScroll={(event) => {
              const element = event.currentTarget;
              pinned.current =
                element.scrollHeight - element.scrollTop - element.clientHeight < 120;
            }}
            sx={{ flex: 1, overflowY: "auto", p: { xs: 1.5, sm: 2.5 } }}
          >
            {chat.loading && (
              <Stack spacing={1.5}>
                <Skeleton
                  variant="rounded"
                  height={44}
                  width="55%"
                  sx={{ alignSelf: "flex-end" }}
                />
                <Skeleton variant="rounded" height={90} />
              </Stack>
            )}
            {empty && (
              <Stack
                spacing={2}
                alignItems="flex-start"
                sx={{ maxWidth: 640, mx: "auto", mt: { xs: 2, sm: 6 } }}
              >
                <Typography variant="h3" component="h2">
                  What would you like to know?
                </Typography>
                <Typography color="text.secondary">
                  Ask about your stock in your own words, send a photo of a delivery note or a part,
                  or ask for a change such as moving stock to a van. Changes are shown to you first
                  and only happen when you confirm them.
                </Typography>
                <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
                  {SUGGESTIONS.map((suggestion) => (
                    <Chip
                      key={suggestion}
                      label={suggestion}
                      variant="outlined"
                      clickable
                      disabled={unavailable !== undefined && unavailable !== "loading"}
                      onClick={() => {
                        setDraft(suggestion);
                      }}
                    />
                  ))}
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  Choosing a suggestion only fills in the message box. Nothing is sent until you
                  press Send.
                </Typography>
              </Stack>
            )}
            <Stack spacing={2.5}>
              {chat.messages.map((message, index) => (
                <Bubble
                  key={message.id}
                  message={message}
                  deciding={chat.deciding}
                  onDecide={chat.decide}
                  canReceivePhotos={features.stockCapture && canManageStock}
                  previousHadPhotos={(chat.messages[index - 1]?.imageCount ?? 0) > 0}
                  onPhotoReceipt={startPhotoReceipt}
                />
              ))}
            </Stack>
            <div ref={bottom} />
          </Box>

          {chat.error !== null && (
            <Alert severity="error" onClose={chat.clearError} sx={{ mx: 2, mb: 1 }}>
              {chat.error}
            </Alert>
          )}

          <Box sx={{ borderTop: 1, borderColor: "divider", p: { xs: 1.25, sm: 2 } }}>
            {photos.length > 0 && (
              <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
                {photos.map((photo, index) => (
                  <Box
                    key={photo.previewUrl.slice(-24) + String(index)}
                    sx={{ position: "relative" }}
                  >
                    <Box
                      component="img"
                      src={photo.previewUrl}
                      alt={`Photo ${String(index + 1)} to send`}
                      sx={{
                        width: 56,
                        height: 56,
                        objectFit: "cover",
                        borderRadius: 1.5,
                        border: 1,
                        borderColor: "divider",
                      }}
                    />
                    <IconButton
                      size="small"
                      aria-label={`Remove photo ${String(index + 1)}`}
                      onClick={() => {
                        setPhotos((existing) =>
                          existing.filter((_, position) => position !== index),
                        );
                      }}
                      sx={{
                        position: "absolute",
                        top: -8,
                        right: -8,
                        bgcolor: "background.paper",
                        border: 1,
                        borderColor: "divider",
                        p: 0.25,
                      }}
                    >
                      <CloseRounded sx={{ fontSize: 14 }} />
                    </IconButton>
                  </Box>
                ))}
              </Stack>
            )}
            {photoError !== null && (
              <Alert
                severity="error"
                sx={{ mb: 1 }}
                onClose={() => {
                  setPhotoError(null);
                }}
              >
                {photoError}
              </Alert>
            )}
            <Stack direction="row" spacing={1} alignItems="flex-end">
              <Tooltip
                title={
                  photos.length >= MAX_AI_IMAGES
                    ? `Up to ${String(MAX_AI_IMAGES)} photos`
                    : "Attach a photo"
                }
              >
                <span>
                  <IconButton
                    component="label"
                    aria-label="Attach a photo"
                    disabled={photos.length >= MAX_AI_IMAGES || unavailable !== undefined}
                  >
                    <AddPhotoAlternateRounded />
                    <input type="file" accept="image/*" multiple hidden onChange={choosePhotos} />
                  </IconButton>
                </span>
              </Tooltip>
              <TextField
                fullWidth
                multiline
                maxRows={6}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                }}
                onKeyDown={onKeyDown}
                placeholder="Ask about your stock, or ask for a change…"
                disabled={unavailable === "off" || unavailable === "limit"}
                slotProps={{
                  htmlInput: {
                    "aria-label": "Message to the assistant",
                    maxLength: MAX_ASSISTANT_MESSAGE_CHARACTERS,
                  },
                }}
              />
              {chat.busy ? (
                <Button
                  variant="outlined"
                  color="inherit"
                  startIcon={<StopRounded />}
                  onClick={chat.stop}
                  sx={{ flexShrink: 0 }}
                >
                  Stop
                </Button>
              ) : (
                <Button
                  variant="contained"
                  endIcon={<SendRounded />}
                  onClick={submit}
                  disabled={
                    unavailable !== undefined || (draft.trim().length === 0 && photos.length === 0)
                  }
                  aria-label="Send"
                  sx={{
                    flexShrink: 0,
                    minWidth: { xs: 48, sm: 64 },
                    px: { xs: 1, sm: 2 },
                    "& .send-label": { display: { xs: "none", sm: "inline" } },
                    "& .MuiButton-endIcon": { ml: { xs: 0, sm: 1 }, mr: { xs: 0, sm: -0.5 } },
                  }}
                >
                  <span className="send-label">Send</span>
                </Button>
              )}
            </Stack>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: "block", mt: 0.75 }}
            >
              {info?.enabled === true
                ? `Pressing Send sends your message${photos.length > 0 ? " and photos" : ""} to ${info.providerHost ?? "the AI provider"} and may use AI credit. Looking things up is free; so is confirming a change.`
                : "Pressing Send sends your message to the AI provider and may use AI credit."}
            </Typography>
          </Box>
        </Paper>
      </Stack>
    </Box>
  );
}

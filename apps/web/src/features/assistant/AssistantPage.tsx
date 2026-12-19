import ArrowDownwardRounded from "@mui/icons-material/ArrowDownwardRounded";
import CheckRounded from "@mui/icons-material/CheckRounded";
import ContentCopyRounded from "@mui/icons-material/ContentCopyRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  IconButton,
  Skeleton,
  Stack,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { MAX_AI_IMAGES, type AiImageInput } from "@stockcontrol/contracts";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ReactElement,
} from "react";

import { Link as RouterLink, useNavigate, useSearchParams } from "react-router-dom";

import { useAuth } from "../../auth/AuthContext";
import { useCapability } from "../../auth/useCapability";
import { offerCaptureHandoff } from "../stock-capture/handoff";
import { useApi, useResource } from "../../api/ApiContext";
import { prepareAiImage } from "../../components/ai/ai-images";
import { useHeaderSlot } from "../../layout/HeaderSlot";
import { ActionCard } from "./ActionCard";
import { ChatMenu } from "./ChatMenu";
import { Composer, type PendingPhoto } from "./Composer";
import { Markdown } from "./Markdown";
import { cursorSx, fadeInSx, shimmerSx } from "./motion";
import { StepList } from "./StepList";
import { useAssistant, type FailedSend, type ThreadMessage } from "./use-assistant";
import { useSmoothText, withoutUnfinishedTableRow } from "./use-smooth-text";

const SUGGESTIONS = [
  "What is in the inventory?",
  "What are we running low on?",
  "What should I reorder?",
  "What was delivered this week?",
] as const;

/*
 * Pixels spelled out: in MUI's sx a bare 1 means 100%, which made this heading
 * as wide as the page and gave the Assistant a sideways scroll on a desktop.
 */
const visuallyHidden = {
  position: "absolute",
  width: "1px",
  height: "1px",
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
} as const;

/** Reading width: wide enough for a table, narrow enough to read a sentence. */
const COLUMN = 760;

function CopyButton({ text }: { readonly text: string }): ReactElement {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => {
      setCopied(false);
    }, 2000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [copied]);
  const copy = (): void => {
    // Not every browser context offers the clipboard (plain http, some in-app
    // browsers); say nothing rather than claim a copy that did not happen.
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
      },
      () => undefined,
    );
  };
  return (
    <Tooltip title={copied ? "Copied" : "Copy answer"}>
      <IconButton
        size="small"
        aria-label={copied ? "Copied" : "Copy answer"}
        onClick={copy}
        sx={{ color: "text.secondary", width: 36, height: 36 }}
      >
        {copied ? <CheckRounded fontSize="small" /> : <ContentCopyRounded fontSize="small" />}
      </IconButton>
    </Tooltip>
  );
}

function Message({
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
  const streaming = message.streaming === true;
  const revealed = useSmoothText(message.text, streaming);
  const shown = streaming ? withoutUnfinishedTableRow(revealed) : revealed;
  const items = Array.from(
    new Map(
      message.steps.flatMap((step) => step.items ?? []).map((item) => [item.id, item]),
    ).values(),
  ).slice(0, 5);

  if (message.role === "user") {
    return (
      <Box sx={{ display: "flex", justifyContent: "flex-end", ...fadeInSx }}>
        <Box
          sx={{
            px: 2,
            py: 1.1,
            maxWidth: { xs: "88%", md: "75%" },
            bgcolor: "#EEF1F6",
            borderRadius: "20px",
          }}
        >
          <Typography sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {message.text}
          </Typography>
          {message.imageCount > 0 && (
            <Typography variant="caption" color="text.secondary">
              {message.imageCount === 1
                ? "1 photo attached"
                : `${String(message.imageCount)} photos attached`}
            </Typography>
          )}
        </Box>
      </Box>
    );
  }

  const waiting = streaming && message.text.length === 0 && message.steps.length === 0;
  return (
    <Box sx={{ minWidth: 0, ...fadeInSx }}>
      <StepList steps={message.steps} working={streaming} />
      {waiting && (
        <Typography role="status" sx={{ ...shimmerSx, fontWeight: 600 }}>
          Thinking…
        </Typography>
      )}
      {shown.length > 0 && <Markdown text={shown} />}
      {streaming && (shown.length > 0 || message.steps.length > 0) && (
        <Box component="span" aria-hidden sx={cursorSx} />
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
        !streaming &&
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
      {!streaming && message.text.length > 0 && (
        <Box sx={{ mt: 0.5, ml: -0.75 }}>
          <CopyButton text={message.text} />
        </Box>
      )}
    </Box>
  );
}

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
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("md"));
  const headerSlot = useHeaderSlot();
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const lastTop = useRef(0);
  const [atBottom, setAtBottom] = useState(true);

  const info = status.data;
  const unavailable =
    info === undefined
      ? "loading"
      : !info.enabled
        ? "off"
        : info.limitReached
          ? "limit"
          : undefined;

  const toBottom = useCallback((): void => {
    const element = scroller.current;
    if (element !== null) element.scrollTop = element.scrollHeight;
  }, []);

  // Follow the answer only while the reader is at the bottom: somebody who
  // scrolled up to re-read a table must not be dragged away from it.
  useEffect(() => {
    if (pinned.current) toBottom();
  }, [chat.messages, toBottom]);
  useEffect(() => {
    // Scrolling fires onScroll, which brings the "Jump to latest" state back in step.
    pinned.current = true;
    toBottom();
  }, [chat.conversationId, toBottom]);
  useEffect(() => {
    const element = content.current;
    if (element === null) return undefined;
    const observer = new ResizeObserver(() => {
      if (pinned.current) toBottom();
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [toBottom]);

  const submit = (): void => {
    const text = draft.trim();
    if (chat.busy || unavailable !== undefined || (text.length === 0 && photos.length === 0))
      return;
    pinned.current = true;
    setAtBottom(true);
    chat.send(
      text,
      photos.map((photo) => photo.image),
    );
    setDraft("");
    setPhotos([]);
    setPhotoError(null);
  };

  const choosePhotos = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(event.target.files ?? []).slice(0, MAX_AI_IMAGES - photos.length);
    event.target.value = "";
    setPhotoError(null);
    Promise.all(files.map(prepareAiImage))
      .then((images: AiImageInput[]) => {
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
  // On a wide screen the greeting and the box sit together in the middle, as in
  // ChatGPT; on a phone the box stays where the thumb is.
  const centred = empty && !phone;
  const column = {
    width: "100%",
    maxWidth: COLUMN,
    mx: "auto",
    px: { xs: 1.5, md: 2 },
    boxSizing: "border-box",
  } as const;

  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        minHeight: 0,
        bgcolor: "background.paper",
      }}
    >
      <Box component="h1" sx={visuallyHidden}>
        Assistant
      </Box>
      <ChatMenu chat={chat} status={info} phone={phone} headerSlot={headerSlot} />

      {(unavailable === "off" || unavailable === "limit") && (
        <Box sx={{ ...column, mb: 1 }}>
          {unavailable === "off" ? (
            <Alert severity="info">
              The assistant has not been set up yet. An administrator needs to add an AI provider
              first.
            </Alert>
          ) : (
            <Alert severity="warning">
              This month&apos;s AI spending limit has been reached, so the assistant is paused until
              next month or until an administrator raises the limit. Your chats are still here to
              read.
            </Alert>
          )}
        </Box>
      )}

      <Box
        sx={{
          display: "flex",
          flexDirection: "column",
          flex: 1,
          minHeight: 0,
          justifyContent: centred ? "center" : "flex-start",
          position: "relative",
        }}
      >
        <Box
          ref={scroller}
          role="log"
          aria-live="polite"
          aria-label="Conversation"
          onScroll={(event) => {
            const element = event.currentTarget;
            const near = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
            // Only a move upward is the reader leaving the bottom. Judging by
            // distance alone mistook the page growing under a streaming answer
            // for the reader scrolling away, and the page stopped following.
            if (element.scrollTop < lastTop.current - 2) pinned.current = false;
            else if (near) pinned.current = true;
            lastTop.current = element.scrollTop;
            setAtBottom(pinned.current);
          }}
          sx={{
            order: 1,
            flex: centred ? "none" : 1,
            overflowY: "auto",
            minHeight: 0,
            display: empty ? "flex" : "block",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Box ref={content} sx={{ ...column, py: 2 }}>
            {chat.loading && (
              <Stack spacing={1.5}>
                <Skeleton
                  variant="rounded"
                  height={44}
                  width="55%"
                  sx={{ alignSelf: "flex-end", ml: "auto" }}
                />
                <Skeleton variant="rounded" height={90} />
              </Stack>
            )}
            {empty && (
              <Typography
                component="h2"
                variant="h2"
                sx={{ textAlign: "center", mb: centred ? 3 : 0, ...fadeInSx }}
              >
                What can I help with?
              </Typography>
            )}
            <Stack spacing={3}>
              {chat.messages.map((message, index) => (
                <Message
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
          </Box>
        </Box>

        {!atBottom && !empty && (
          <Tooltip title="Jump to latest">
            <IconButton
              aria-label="Jump to latest"
              onClick={() => {
                pinned.current = true;
                setAtBottom(true);
                toBottom();
              }}
              sx={{
                position: "absolute",
                left: "50%",
                transform: "translateX(-50%)",
                bottom: { xs: 132, md: 148 },
                zIndex: 2,
                bgcolor: "background.paper",
                border: 1,
                borderColor: "divider",
                boxShadow: 2,
                "&:hover": { bgcolor: "background.paper" },
              }}
            >
              <ArrowDownwardRounded />
            </IconButton>
          </Tooltip>
        )}

        <Box
          sx={{
            ...column,
            order: 3,
            position: "relative",
            // On a phone the bar's round Scan button stands a little above the bar.
            pb: { xs: 3.5, md: 2 },
            pt: 0.5,
            // A soft edge, so the last line scrolls under the box instead of
            // being cut off by it.
            "&::before": centred
              ? undefined
              : {
                  content: '""',
                  position: "absolute",
                  left: 0,
                  right: 0,
                  top: -24,
                  height: 24,
                  pointerEvents: "none",
                  background: "linear-gradient(transparent, #fff)",
                },
          }}
        >
          {chat.error !== null && (
            <Alert severity="error" onClose={chat.clearError} sx={{ mb: 1 }}>
              {chat.error}
            </Alert>
          )}
          <Composer
            draft={draft}
            onDraft={setDraft}
            photos={photos}
            onRemovePhoto={(index) => {
              setPhotos((existing) => existing.filter((_, position) => position !== index));
            }}
            onChoosePhotos={choosePhotos}
            photoError={photoError}
            onDismissPhotoError={() => {
              setPhotoError(null);
            }}
            busy={chat.busy}
            unavailable={unavailable}
            status={info}
            onSubmit={submit}
            onStop={chat.stop}
          />
        </Box>

        {empty && (
          <Stack
            direction="row"
            spacing={1}
            aria-label="Suggestions"
            role="group"
            sx={{
              ...column,
              order: { xs: 2, md: 4 },
              justifyContent: { md: "center" },
              flexWrap: { xs: "nowrap", md: "wrap" },
              rowGap: 1,
              overflowX: { xs: "auto", md: "visible" },
              pb: { xs: 1, md: 0 },
              mt: { md: 0.5 },
              scrollbarWidth: "none",
              "&::-webkit-scrollbar": { display: "none" },
              "& > *": { flex: "none" },
            }}
          >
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
                sx={{ height: 36, borderRadius: 99, bgcolor: "background.paper" }}
              />
            ))}
          </Stack>
        )}
      </Box>
    </Box>
  );
}

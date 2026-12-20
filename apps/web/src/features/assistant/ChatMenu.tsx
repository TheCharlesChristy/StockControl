import AddRounded from "@mui/icons-material/AddRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import EditNoteRounded from "@mui/icons-material/EditNoteRounded";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import {
  Box,
  Button,
  IconButton,
  List,
  ListItemButton,
  ListItemText,
  InputAdornment,
  ListSubheader,
  Popover,
  Stack,
  Tooltip,
  TextField,
  Typography,
} from "@mui/material";
import type { AiStatusResponse, AssistantConversationSummary } from "@stockcontrol/contracts";
import { Fragment, useState, type ReactElement } from "react";

import { SwitcherSheet } from "../../components/SwitcherBar";
import { InHeaderSlot } from "../../layout/HeaderSlot";
import { formatUsd } from "./cost";
import type { AssistantChat } from "./use-assistant";

const DAY = 24 * 60 * 60 * 1000;

export type ChatGroup = "Today" | "Previous 7 days" | "Older";

/** Which heading a chat sits under, by when it was last used. */
export function groupOf(updatedAt: string, now: Date = new Date()): ChatGroup {
  const age = now.getTime() - new Date(updatedAt).getTime();
  if (new Date(updatedAt).toDateString() === now.toDateString()) return "Today";
  return age < 7 * DAY ? "Previous 7 days" : "Older";
}

function UsageLine({
  status,
}: {
  readonly status: AiStatusResponse | undefined;
}): ReactElement | null {
  if (status?.enabled !== true) return null;
  return (
    <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
      This month {formatUsd(status.monthSpendUsd)}
      {status.monthlyLimitUsd === null ? "" : ` of ${formatUsd(status.monthlyLimitUsd)}`}.{" "}
      {status.model} at {status.providerHost}.
    </Typography>
  );
}

function ChatRow({
  conversation,
  selected,
  onOpen,
  onDelete,
}: {
  readonly conversation: AssistantConversationSummary;
  readonly selected: boolean;
  readonly onOpen: () => void;
  readonly onDelete: () => void;
}): ReactElement {
  const [confirming, setConfirming] = useState(false);
  return (
    <ListItemButton
      selected={selected}
      onClick={onOpen}
      sx={{ borderRadius: 2, pr: 0.5, minHeight: 44 }}
    >
      <ListItemText primary={conversation.title} slotProps={{ primary: { noWrap: true } }} />
      {confirming ? (
        <Button
          size="small"
          color="error"
          onClick={(event) => {
            event.stopPropagation();
            setConfirming(false);
            onDelete();
          }}
          onBlur={() => {
            setConfirming(false);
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
              setConfirming(true);
            }}
            sx={{ color: "text.secondary" }}
          >
            <DeleteOutlineRounded fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
    </ListItemButton>
  );
}

function ChatList({
  chat,
  status,
  onDone,
  focusSearch,
}: {
  readonly chat: AssistantChat;
  readonly status: AiStatusResponse | undefined;
  readonly onDone: () => void;
  /** Not on a phone, where focusing the box would throw the keyboard up unasked. */
  readonly focusSearch: boolean;
}): ReactElement {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matching =
    needle.length === 0
      ? chat.conversations
      : chat.conversations.filter((conversation) =>
          conversation.title.toLowerCase().includes(needle),
        );
  return (
    <Stack sx={{ minHeight: 0 }}>
      <ListItemButton
        onClick={() => {
          chat.startNew();
          onDone();
        }}
        sx={{ borderRadius: 2, fontWeight: 700, gap: 1, minHeight: 44 }}
      >
        <AddRounded fontSize="small" />
        New chat
      </ListItemButton>
      {chat.conversations.length > 0 && (
        <TextField
          size="small"
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          placeholder="Search chats"
          autoFocus={focusSearch}
          slotProps={{
            htmlInput: { "aria-label": "Search your chats" },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchRounded fontSize="small" />
                </InputAdornment>
              ),
            },
          }}
          sx={{ mx: 0.5, my: 1 }}
        />
      )}
      <List dense disablePadding aria-label="Your chats" sx={{ overflowY: "auto" }}>
        {needle.length > 0 && matching.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, py: 1 }}>
            No chats match &ldquo;{query.trim()}&rdquo;.
          </Typography>
        )}
        {chat.conversations.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, py: 1 }}>
            Your chats will appear here. They are private to you and removed after 90 days.
          </Typography>
        )}
        {matching.map((conversation, index) => {
          const group = groupOf(conversation.updatedAt);
          const previous = matching[index - 1];
          return (
            <Fragment key={conversation.id}>
              {(previous === undefined || groupOf(previous.updatedAt) !== group) && (
                <ListSubheader
                  component="li"
                  disableSticky
                  sx={{ lineHeight: 2.4, bgcolor: "transparent", fontWeight: 700 }}
                >
                  {group}
                </ListSubheader>
              )}
              <ChatRow
                conversation={conversation}
                selected={conversation.id === chat.conversationId}
                onOpen={() => {
                  chat.open(conversation.id);
                  onDone();
                }}
                onDelete={() => {
                  void chat.remove(conversation.id);
                }}
              />
            </Fragment>
          );
        })}
      </List>
      <Box sx={{ borderTop: 1, borderColor: "divider", mt: 1, pt: 1, px: 1.5 }}>
        <UsageLine status={status} />
      </Box>
    </Stack>
  );
}

/**
 * The control for "which chat am I in": the chat's name, which opens a
 * dropdown to search and pick your chats, and a button for a new one. On a wide
 * screen it sits in the app header beside the page title; on a phone, where the
 * header has no room, in a strip above the conversation. It is a dropdown
 * (a sheet on a phone) rather than a column of its own because the app already
 * has a side bar and a second one beside it was too much.
 */
export function ChatMenu({
  chat,
  status,
  phone,
  headerSlot,
}: {
  readonly chat: AssistantChat;
  readonly status: AiStatusResponse | undefined;
  readonly phone: boolean;
  readonly headerSlot: HTMLElement | null;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const title =
    chat.conversations.find((conversation) => conversation.id === chat.conversationId)?.title ??
    "New chat";
  const close = (): void => {
    setOpen(false);
  };
  const inHeader = !phone && headerSlot !== null;
  const control = (
    <Stack
      direction="row"
      alignItems="center"
      justifyContent="space-between"
      sx={{
        minWidth: 0,
        ...(inHeader
          ? { pl: 1.5, borderLeft: 1, borderColor: "divider" }
          : { px: { xs: 1, md: 2 }, py: 0.75 }),
      }}
    >
      <Button
        ref={setAnchor}
        color="inherit"
        onClick={() => {
          setOpen(true);
        }}
        aria-haspopup="dialog"
        aria-label={`Your chats. Current chat: ${title}`}
        endIcon={<ExpandMoreRounded />}
        sx={{
          minHeight: 44,
          minWidth: 0,
          maxWidth: { xs: "calc(100% - 56px)", md: 360 },
          fontWeight: 700,
          fontSize: "0.95rem",
          textTransform: "none",
          borderRadius: 2.5,
          "& .title": { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
        }}
      >
        <span className="title">{title}</span>
      </Button>
      <Tooltip title="New chat">
        <IconButton aria-label="New chat" onClick={chat.startNew} sx={{ width: 44, height: 44 }}>
          <EditNoteRounded />
        </IconButton>
      </Tooltip>
      {phone ? (
        <SwitcherSheet open={open} title="Your chats" onClose={close}>
          <ChatList chat={chat} status={status} onDone={close} focusSearch={false} />
        </SwitcherSheet>
      ) : (
        <Popover
          open={open}
          anchorEl={anchor}
          onClose={close}
          anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
          slotProps={{
            paper: {
              "aria-label": "Your chats",
              sx: {
                width: 340,
                maxHeight: "70dvh",
                p: 1,
                mt: 0.5,
                borderRadius: 3,
                display: "flex",
              },
            },
          }}
        >
          <ChatList chat={chat} status={status} onDone={close} focusSearch />
        </Popover>
      )}
    </Stack>
  );
  return inHeader ? <InHeaderSlot slot={headerSlot}>{control}</InHeaderSlot> : control;
}

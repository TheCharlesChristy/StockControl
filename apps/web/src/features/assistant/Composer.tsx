import AddRounded from "@mui/icons-material/AddRounded";
import ArrowUpwardRounded from "@mui/icons-material/ArrowUpwardRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import StopRounded from "@mui/icons-material/StopRounded";
import { Alert, Box, IconButton, InputBase, Stack, Tooltip, Typography } from "@mui/material";
import {
  MAX_AI_IMAGES,
  MAX_ASSISTANT_MESSAGE_CHARACTERS,
  type AiImageInput,
  type AiStatusResponse,
} from "@stockcontrol/contracts";
import type { ChangeEvent, KeyboardEvent, ReactElement } from "react";

export interface PendingPhoto {
  readonly image: AiImageInput;
  readonly previewUrl: string;
}

interface ComposerProps {
  readonly draft: string;
  readonly onDraft: (text: string) => void;
  readonly photos: readonly PendingPhoto[];
  readonly onRemovePhoto: (index: number) => void;
  readonly onChoosePhotos: (event: ChangeEvent<HTMLInputElement>) => void;
  readonly photoError: string | null;
  readonly onDismissPhotoError: () => void;
  readonly busy: boolean;
  /** Why sending is not possible right now, if it is not. */
  readonly unavailable: "loading" | "off" | "limit" | undefined;
  readonly status: AiStatusResponse | undefined;
  readonly onSubmit: () => void;
  readonly onStop: () => void;
}

/**
 * The message box. Sending is only ever this box's Send button or Enter; the
 * line under it says, every time, where the message goes and that it may use
 * AI credit, because that is the one place a person decides to spend.
 */
export function Composer({
  draft,
  onDraft,
  photos,
  onRemovePhoto,
  onChoosePhotos,
  photoError,
  onDismissPhotoError,
  busy,
  unavailable,
  status,
  onSubmit,
  onStop,
}: ComposerProps): ReactElement {
  const blocked = unavailable !== undefined;
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onSubmit();
    }
  };
  const nothingToSend = draft.trim().length === 0 && photos.length === 0;
  return (
    <Box sx={{ width: "100%" }}>
      {photoError !== null && (
        <Alert severity="error" sx={{ mb: 1 }} onClose={onDismissPhotoError}>
          {photoError}
        </Alert>
      )}
      <Box
        sx={{
          border: 1,
          borderColor: "divider",
          borderRadius: "26px",
          bgcolor: "background.paper",
          boxShadow: "0 2px 12px rgba(23,32,51,0.08)",
          px: 1,
          py: 0.75,
          transition: "border-color 150ms, box-shadow 150ms",
          "&:focus-within": {
            borderColor: "primary.main",
            boxShadow: "0 2px 14px rgba(0,48,157,0.14)",
          },
        }}
      >
        {photos.length > 0 && (
          <Stack direction="row" spacing={1} sx={{ px: 1, pt: 0.75, pb: 0.5 }}>
            {photos.map((photo, index) => (
              <Box key={photo.previewUrl.slice(-24) + String(index)} sx={{ position: "relative" }}>
                <Box
                  component="img"
                  src={photo.previewUrl}
                  alt={`Photo ${String(index + 1)} to send`}
                  sx={{
                    width: 56,
                    height: 56,
                    objectFit: "cover",
                    borderRadius: 2,
                    border: 1,
                    borderColor: "divider",
                  }}
                />
                <IconButton
                  size="small"
                  aria-label={`Remove photo ${String(index + 1)}`}
                  onClick={() => {
                    onRemovePhoto(index);
                  }}
                  sx={{
                    position: "absolute",
                    top: -8,
                    right: -8,
                    bgcolor: "background.paper",
                    border: 1,
                    borderColor: "divider",
                    p: 0.25,
                    "&:hover": { bgcolor: "background.paper" },
                  }}
                >
                  <CloseRounded sx={{ fontSize: 14 }} />
                </IconButton>
              </Box>
            ))}
          </Stack>
        )}
        <Stack direction="row" spacing={0.5} alignItems="flex-end">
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
                disabled={photos.length >= MAX_AI_IMAGES || blocked}
                sx={{ width: 44, height: 44, color: "text.secondary" }}
              >
                <AddRounded />
                <input type="file" accept="image/*" multiple hidden onChange={onChoosePhotos} />
              </IconButton>
            </span>
          </Tooltip>
          <InputBase
            fullWidth
            multiline
            maxRows={8}
            value={draft}
            onChange={(event) => {
              onDraft(event.target.value);
            }}
            onKeyDown={onKeyDown}
            placeholder="Ask about your stock, or ask for a change"
            disabled={unavailable === "off" || unavailable === "limit"}
            slotProps={{
              input: {
                "aria-label": "Message to the assistant",
                maxLength: MAX_ASSISTANT_MESSAGE_CHARACTERS,
              },
            }}
            sx={{ py: 1.25, fontSize: "1rem", alignItems: "flex-end" }}
          />
          {busy ? (
            <Tooltip title="Stop">
              <IconButton
                aria-label="Stop"
                onClick={onStop}
                sx={{
                  width: 40,
                  height: 40,
                  m: 0.25,
                  bgcolor: "text.primary",
                  color: "background.paper",
                  "&:hover": { bgcolor: "text.primary" },
                }}
              >
                <StopRounded fontSize="small" />
              </IconButton>
            </Tooltip>
          ) : (
            <IconButton
              aria-label="Send"
              onClick={onSubmit}
              disabled={blocked || nothingToSend}
              sx={{
                width: 40,
                height: 40,
                m: 0.25,
                bgcolor: "primary.main",
                color: "primary.contrastText",
                transition: "background-color 150ms",
                "&:hover": { bgcolor: "primary.dark" },
                "&.Mui-disabled": {
                  bgcolor: "action.disabledBackground",
                  color: "background.paper",
                },
              }}
            >
              <ArrowUpwardRounded />
            </IconButton>
          )}
        </Stack>
      </Box>
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ display: "block", textAlign: "center", mt: 0.75, px: 1 }}
      >
        {status?.enabled === true
          ? `Send shares your message${photos.length > 0 ? " and photos" : ""} with ${status.providerHost ?? "the AI provider"} and may use AI credit.`
          : "Send shares your message with the AI provider and may use AI credit."}
      </Typography>
    </Box>
  );
}

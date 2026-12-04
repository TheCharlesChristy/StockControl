import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import type { ReactElement } from "react";

import type { CapturedPhoto } from "../scan/photo-tray";
import type { CaptureHandoff } from "./handoff";

export function ReceiptPhotoPreviews({
  photos,
}: {
  readonly photos: readonly CapturedPhoto[];
}): ReactElement | null {
  if (photos.length === 0) return null;
  return (
    <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
      {photos.map((photo) => (
        <Box
          key={photo.ordinal}
          component="img"
          src={photo.previewUrl}
          alt={`Receipt photo ${photo.ordinal}`}
          sx={{ width: 80, height: 80, objectFit: "cover", borderRadius: 1 }}
        />
      ))}
    </Stack>
  );
}

export function ReceiptPhotoHandoff({
  offer,
  busy,
  error,
  onIdentify,
  onManual,
  onExistingItem,
  onDiscard,
}: {
  readonly offer: CaptureHandoff;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onIdentify: () => void;
  readonly onManual: () => void;
  readonly onExistingItem: () => void;
  readonly onDiscard: () => void;
}): ReactElement {
  return (
    <Stack spacing={2}>
      <Typography component="h2" variant="h4">
        Photos from Assistant
      </Typography>
      {error !== null && <Alert severity="error">{error}</Alert>}
      <ReceiptPhotoPreviews photos={offer.photos} />
      {offer.name !== undefined && <Typography>Suggested item: {offer.name}</Typography>}
      {offer.partNumber !== undefined && (
        <Typography>Suggested part number: {offer.partNumber}</Typography>
      )}
      <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
        <Button variant="contained" disabled={busy} onClick={onIdentify}>
          Identify with AI
        </Button>
        <Button disabled={busy} onClick={onManual}>
          Enter details manually
        </Button>
        {offer.item !== undefined && (
          <Button disabled={busy} onClick={onExistingItem}>
            Receive {offer.item.reference}
          </Button>
        )}
        <Button disabled={busy} onClick={onDiscard}>
          Discard photos
        </Button>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        Identify with AI sends these photos to the recognition service and may use AI credit.
      </Typography>
    </Stack>
  );
}

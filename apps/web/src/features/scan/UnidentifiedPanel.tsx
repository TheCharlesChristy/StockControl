import AddAPhotoRounded from "@mui/icons-material/AddAPhotoRounded";
import AutoAwesomeRounded from "@mui/icons-material/AutoAwesomeRounded";
import LockOutlined from "@mui/icons-material/LockOutlined";
import PhotoLibraryRounded from "@mui/icons-material/PhotoLibraryRounded";
import ReplayRounded from "@mui/icons-material/ReplayRounded";
import { Box, Button, Stack, Typography } from "@mui/material";
import type { ChangeEvent, ReactElement } from "react";

import type { CapturedPhoto } from "./photo-tray";
import { PhotoTray } from "./PhotoTray";

/**
 * How another photo is added from here, which is not the same question on
 * every device: a phone goes back to the viewfinder, and a desktop with no
 * camera opens its file picker. Modelling it as one closed union keeps the
 * panel from having to guess, and keeps a device without a camera from being
 * offered a camera.
 */
export type AddPhotoAction =
  | { readonly kind: "camera"; readonly onClick: () => void }
  | { readonly kind: "file"; readonly onChange: (event: ChangeEvent<HTMLInputElement>) => void };

interface UnidentifiedPanelProps {
  /** What was read but matched nothing, or null when the photo held no code. */
  readonly code: string | null;
  readonly photos: readonly CapturedPhoto[];
  readonly onDiscardPhoto: (ordinal: number) => void;
  /** Whether this person may send photos for identification: Office and Admin,
   *  where the installation has assisted capture switched on. */
  readonly canAddItem: boolean;
  readonly addPhoto: AddPhotoAction;
  readonly countingShelf?: boolean;
  readonly onManual?: (() => void) | undefined;
  readonly onAddItem: () => void;
  readonly onRetake: () => void;
}

/**
 * What the sheet says when it could not work out what it is looking at.
 *
 * A match needs no screen — the sheet leaves for the item's page. This is the
 * other half, and it exists to make the dead end into a question: yes, this is
 * something new, have it identified.
 *
 * Pressing the button is also the opt-in. Photos taken here are read on the device,
 * which is how the barcode path costs nothing and discloses nothing; sending
 * them to be identified is a different act, so it is never a side effect of
 * taking a photo and never remembered between scans. This button is the only
 * route to it, and it is offered only to a role the server would accept.
 *
 * Plain content, deliberately: the camera lays it over the bottom of the
 * picture, and the no-camera screen shows it inline in an ordinary dialog. The
 * question is the same either way, so it is written once.
 */
export function UnidentifiedPanel({
  code,
  photos,
  onDiscardPhoto,
  canAddItem,
  addPhoto,
  onAddItem,
  onManual,
  countingShelf = false,
  onRetake,
}: UnidentifiedPanelProps): ReactElement {
  const photoCount = photos.length;
  const hasPhotos = photoCount > 0;
  const one = photoCount === 1;

  const addPhotoButton = (label: string, primary: boolean): ReactElement =>
    addPhoto.kind === "camera" ? (
      <Button
        fullWidth
        variant={primary ? "contained" : "text"}
        size={primary ? "large" : "medium"}
        startIcon={<AddAPhotoRounded />}
        onClick={addPhoto.onClick}
      >
        {label}
      </Button>
    ) : (
      <Button
        fullWidth
        component="label"
        variant={primary ? "contained" : "text"}
        size={primary ? "large" : "medium"}
        startIcon={<PhotoLibraryRounded />}
      >
        {label}
        <input type="file" accept="image/*" multiple hidden onChange={addPhoto.onChange} />
      </Button>
    );

  return (
    <Stack spacing={1.75}>
      <Box>
        <Typography variant="h4" component="p">
          {onManual === undefined ? "Not recognised" : "Add this item to stock"}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {code === null
            ? "No barcode or QR code was found in that photo."
            : `Nothing in the catalogue uses “${code}”.`}
        </Typography>
      </Box>

      {photoCount > 1 && <PhotoTray photos={photos} onDiscard={onDiscardPhoto} />}

      {canAddItem ? (
        <>
          <Typography variant="body2">
            {hasPhotos
              ? "Is it something new? An AI service can look at your photo and suggest what it is. You can still match it to an item already in the catalogue before anything changes in stock."
              : addPhoto.kind === "camera"
                ? "Take a photo of it and an AI service can suggest what it is."
                : "Add a photo of it and an AI service can suggest what it is."}
          </Typography>

          {hasPhotos && (
            <Stack direction="row" spacing={1} alignItems="flex-start">
              <LockOutlined fontSize="small" color="action" sx={{ mt: 0.25 }} />
              <Typography variant="caption" color="text.secondary">
                {one
                  ? "Nothing has left this device. Pressing the button sends the photo to the AI provider, which may use AI credit."
                  : `Nothing has left this device. Pressing the button sends all ${String(photoCount)} photos to the AI provider, which may use AI credit.`}
              </Typography>
            </Stack>
          )}

          <Stack spacing={1}>
            {hasPhotos ? (
              <>
                <Button
                  variant="contained"
                  size="large"
                  startIcon={<AutoAwesomeRounded />}
                  onClick={onAddItem}
                >
                  {countingShelf ? "Count, then identify with AI" : "Identify with AI"}
                </Button>
                {onManual !== undefined && (
                  <Button variant="outlined" onClick={onManual}>
                    Enter details manually
                  </Button>
                )}
                <Stack direction="row" spacing={1}>
                  {/* Extra angles are the one thing that reliably improves a
                   *  recognition result, and the moment to offer them is
                   *  before the photos are sent, not after. */}
                  {addPhotoButton("Another angle", false)}
                  <Button fullWidth startIcon={<ReplayRounded />} onClick={onRetake}>
                    Start again
                  </Button>
                </Stack>
              </>
            ) : (
              addPhotoButton("Photograph it", true)
            )}
          </Stack>
        </>
      ) : (
        <>
          <Typography variant="body2">
            {code === null
              ? "A closer, better-lit shot of the label usually reads. An office user can add an item StockControl does not know about."
              : "An office user can add an item StockControl does not know about."}
          </Typography>
          <Button variant="contained" size="large" startIcon={<ReplayRounded />} onClick={onRetake}>
            Try again
          </Button>
        </>
      )}
    </Stack>
  );
}

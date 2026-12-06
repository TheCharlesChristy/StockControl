import type { AssistantItemLink } from "@stockcontrol/contracts";

import { revokePreviews, type CapturedPhoto } from "../scan/photo-tray";

/*
 * How photographs cross from the scan sheet, which can be opened from any
 * screen, to the Goods in page that owns the list.
 *
 * Not router state: `File` handles survive a structured clone, so history
 * state would accept them, and would then keep image bytes alive in session
 * history across reloads and back-navigation — exactly what section 16 says
 * this feature must not do. A module-level slot is emptied by the first reader
 * and holds nothing afterwards.
 *
 * Nothing here is authority, and nothing here is sent: the page adds them to the
 * list as held photographs, and only the Identify press there uploads them
 * through the ordinary routes, each of which the server authorises on its own.
 */

export interface CaptureHandoff {
  readonly photos: readonly CapturedPhoto[];
  readonly name?: string;
  readonly partNumber?: string;
  readonly item?: AssistantItemLink;
  readonly conversationId?: string;
}

let offered: CaptureHandoff | null = null;

/** Replaces anything already waiting; an abandoned offer is not worth keeping
 *  and its previews would otherwise leak. */
export const offerPhotosToCapture = (photos: readonly CapturedPhoto[]): void => {
  offerCaptureHandoff({ photos });
};

export const offerCaptureHandoff = (handoff: CaptureHandoff): void => {
  discardOfferedPhotos();
  offered = handoff;
};

export const takeCaptureHandoff = (): CaptureHandoff | null => {
  const photos = offered;
  offered = null;
  return photos;
};

export const takeOfferedPhotos = (): readonly CapturedPhoto[] | null =>
  takeCaptureHandoff()?.photos ?? null;

export const discardOfferedPhotos = (): void => {
  if (offered === null) return;
  revokePreviews(offered.photos);
  offered = null;
};

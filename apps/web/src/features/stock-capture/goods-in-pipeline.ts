import type {
  CaptureUploadGrant,
  CommitCaptureEntryRequest,
  RecognitionSessionSummaryView,
} from "@stockcontrol/contracts";

import type { ApiClient } from "../../api/ApiClient";
import { ApiError } from "../../api/ApiClient";
import type { GoodsLine } from "./goods-in";
import {
  CaptureUploadError,
  normaliseImage,
  SourceImageRejectedError,
  uploadToGrant,
  type NormalisedImage,
} from "./upload/normalise";

/**
 * The decode/encode/PUT leg, injectable because none of it exists in jsdom and
 * a journey that cannot be tested is one that ships with a loop in it.
 */
export interface CaptureImagePipeline {
  normalise(source: File): Promise<NormalisedImage>;
  upload(grant: CaptureUploadGrant, image: NormalisedImage): Promise<void>;
}

export const defaultImagePipeline: CaptureImagePipeline = {
  normalise: (source) => normaliseImage(source),
  upload: (grant, image) => uploadToGrant(grant, image),
};

/*
 * Only these carry words written for a person. Anything else is a driver or a
 * network library talking, and the fallback is the right thing to show.
 */
export const messageFor = (caught: unknown, fallback: string): string =>
  caught instanceof ApiError ||
  caught instanceof SourceImageRejectedError ||
  caught instanceof CaptureUploadError
    ? caught.message
    : fallback;

/** A failed send, remembering whether a server session was left behind so the
 *  caller can cancel it instead of leaving it in the queue as stuck. */
export class SendFailure extends Error {
  public constructor(
    message: string,
    public readonly sessionId: string | null,
  ) {
    super(message);
    this.name = "SendFailure";
  }
}

/**
 * Sends one line's photographs and queues it for reading. This is the paid
 * step: the server queues the recognition job when uploads are declared
 * complete, so nothing here may run except from the Identify press.
 *
 * Photographs are re-encoded first so that a file the browser cannot read
 * fails before a session exists, not after.
 */
export const sendLine = async (
  api: ApiClient,
  pipeline: CaptureImagePipeline,
  batchId: string,
  line: GoodsLine,
): Promise<string> => {
  let sessionId: string | null = null;
  try {
    const { photos } = line;
    const normalised = await Promise.all(photos.map((photo) => pipeline.normalise(photo.file)));

    const { session } = await api.startCaptureSession({
      clientSessionId: line.sessionKey,
      batchId,
      photoCount: photos.length,
      localCodes: photos.flatMap((photo) => photo.localCodes),
    });
    sessionId = session.id;

    const { grants } = await api.requestCaptureUploads(session.id, {
      images: normalised.map((image, index) => ({
        ordinal: photos[index]?.ordinal ?? index + 1,
        mediaType: image.mediaType,
        byteLength: image.byteLength,
        sha256: image.sha256,
        width: image.width,
        height: image.height,
      })),
    });
    const grantByOrdinal = new Map(grants.map((grant) => [grant.ordinal, grant]));

    for (const [index, image] of normalised.entries()) {
      const grant = grantByOrdinal.get(photos[index]?.ordinal ?? index + 1);
      /* Skipping would leave a row with no bytes behind it, which the worker
       * only finds out about when it goes looking for the object. */
      if (grant === undefined) {
        throw new CaptureUploadError("That photograph could not be sent. Try again.", false);
      }
      await pipeline.upload(grant, image);
    }

    await api.completeCaptureUploads(session.id, {
      uploadedImageIds: [...grantByOrdinal.values()].map((grant) => grant.imageId),
    });
    return session.id;
  } catch (caught) {
    throw new SendFailure(
      messageFor(caught, "Those photos could not be sent. Try again."),
      sessionId,
    );
  }
};

/** A session with no photographs: what a catalogue match or a typed name rides on. */
export const startManualSession = (
  api: ApiClient,
  batchId: string,
  sessionKey: string,
): Promise<RecognitionSessionSummaryView> =>
  api
    .startCaptureSession({
      manual: true,
      clientSessionId: sessionKey,
      batchId,
      photoCount: 0,
      localCodes: [],
    })
    .then(({ session }) => session);

export const commitCommand = (
  line: GoodsLine,
  sessionId: string,
  locationId: string,
  openingCount: boolean,
): Omit<CommitCaptureEntryRequest, "clientEntryId"> | null => {
  const { choice } = line;
  if (choice === null) return null;

  return {
    sessionId,
    selection:
      choice.kind === "ExistingItem"
        ? { kind: "ExistingItem", itemId: choice.itemId, candidateId: choice.candidateId }
        : {
            kind: "NewItem",
            candidateId: choice.candidateId,
            reference: choice.reference,
            name: choice.name.trim(),
            unit: choice.unit.trim(),
            barcode: choice.barcode,
            partNumber: choice.partNumber,
          },
    quantity: line.quantity,
    locationId,
    acknowledgedDuplicatePartNumber: line.acknowledgedDuplicatePartNumber,
    ...(openingCount ? { openingCount: true as const } : {}),
  };
};

/** Runs `work` over `items` with at most `limit` in flight, in order of start. */
export const runLimited = async <Item>(
  items: readonly Item[],
  limit: number,
  work: (item: Item) => Promise<void>,
): Promise<void> => {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      if (item !== undefined) await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
};

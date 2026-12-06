import {
  MAX_AI_IMAGE_BYTES,
  MAX_AI_IMAGES,
  validationFailed,
  type AiImageInput,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";

import { isRecord } from "../ai/ai-support";

const refuse = (message: string): ApplicationFailureException =>
  new ApplicationFailureException(validationFailed({ images: [message] }));

const startsWith = (bytes: Buffer, signature: readonly number[]): boolean =>
  signature.every((value, index) => bytes[index] === value);

const JPEG = [0xff, 0xd8, 0xff] as const;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/**
 * Photographs are forwarded to the provider and never stored, but they are
 * still bytes a browser claims are an image, so the first bytes are checked
 * against the type they were declared as before anything is sent anywhere.
 */
export const readImages = (raw: unknown): readonly AiImageInput[] => {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw refuse("Those photos could not be read.");
  if (raw.length > MAX_AI_IMAGES) {
    throw refuse(`Send at most ${String(MAX_AI_IMAGES)} photos at a time.`);
  }
  return (raw as unknown[]).map((entry): AiImageInput => {
    if (!isRecord(entry)) throw refuse("Those photos could not be read.");
    const { mediaType, base64 } = entry;
    if ((mediaType !== "image/jpeg" && mediaType !== "image/png") || typeof base64 !== "string") {
      throw refuse("Photos must be JPEG or PNG.");
    }
    if (base64.length > Math.ceil((MAX_AI_IMAGE_BYTES * 4) / 3) + 4) {
      throw refuse("One of those photos is too large.");
    }
    const bytes = Buffer.from(base64, "base64");
    const genuine = mediaType === "image/jpeg" ? startsWith(bytes, JPEG) : startsWith(bytes, PNG);
    if (!genuine) throw refuse("One of those files is not the kind of photo it says it is.");
    return { mediaType, base64 };
  });
};

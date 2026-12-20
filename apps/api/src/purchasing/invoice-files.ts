import {
  invoiceMediaTypes,
  validationFailed,
  type InvoiceMediaType,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";

import { decodeImage } from "../media/image-validation";

const refuse = (message: string): ApplicationFailureException =>
  new ApplicationFailureException(validationFailed({ file: [message] }));

export const isInvoiceMediaType = (value: unknown): value is InvoiceMediaType =>
  typeof value === "string" && (invoiceMediaTypes as readonly string[]).includes(value);

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;

/*
 * Uploaded bytes are not trusted, so the type the browser claims has to match
 * what is in them: a JPEG or PNG is decoded far enough to read its dimensions,
 * and a PDF has to start like one and end like one. That is not a promise the
 * PDF is harmless, which is why the file is only ever sent to the AI provider
 * or handed back as a download, never opened or rendered here.
 */
export const decodeInvoiceFile = (
  input: {
    readonly originalFileName: string;
    readonly mediaType: InvoiceMediaType;
    readonly contentBase64: string;
  },
  maxBytes: number,
): Buffer => {
  if (input.mediaType !== "application/pdf") {
    try {
      return decodeImage(
        {
          originalFileName: input.originalFileName,
          mediaType: input.mediaType,
          contentBase64: input.contentBase64,
        },
        maxBytes,
      ).bytes;
    } catch {
      throw refuse("That file is not a usable JPEG or PNG picture, or it is too large.");
    }
  }

  const name = input.originalFileName;
  if (
    name.trim() !== name ||
    name.length < 1 ||
    name.length > 240 ||
    [...name].some((character) => {
      const code = character.charCodeAt(0);
      return character === "/" || character === "\\" || code <= 0x1f || code === 0x7f;
    })
  ) {
    throw refuse("That file name cannot be used. Rename the file and try again.");
  }
  if (!BASE64.test(input.contentBase64)) throw refuse("That file could not be read.");
  const bytes = Buffer.from(input.contentBase64, "base64");
  if (bytes.length < 1 || bytes.length > maxBytes) {
    throw refuse(
      `That file is too large. The most it can be is ${String(Math.floor(maxBytes / 1_048_576))} MB.`,
    );
  }
  if (
    !bytes.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
    !bytes.subarray(-1_024).includes("%%EOF")
  ) {
    throw refuse("That file is not a complete PDF.");
  }
  return bytes;
};

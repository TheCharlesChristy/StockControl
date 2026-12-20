import type {
  InvoiceMatchFlag,
  InvoiceMediaType,
  InvoicePaymentStatus,
  InvoiceUploadRequest,
} from "@stockcontrol/contracts";
import { MAX_INVOICE_BYTES } from "@stockcontrol/contracts";

export const paymentLabels: Readonly<Record<InvoicePaymentStatus, string>> = {
  Unpaid: "To pay",
  PartPaid: "Part paid",
  Paid: "Paid",
  Disputed: "Query with supplier",
  Void: "Cancelled",
};

export const paymentColours: Readonly<
  Record<InvoicePaymentStatus, "default" | "error" | "info" | "success" | "warning">
> = {
  Unpaid: "warning",
  PartPaid: "info",
  Paid: "success",
  Disputed: "error",
  Void: "default",
};

/** Said the way the office would say it to a supplier, not as a code. */
export const flagLabels: Readonly<Record<InvoiceMatchFlag, string>> = {
  NotInvoiced: "Delivered, no invoice yet",
  InvoicedMoreThanReceived: "Invoiced for more than arrived",
  InvoicedMoreThanOrdered: "Invoiced for more than ordered",
  PriceHigher: "Price higher than ordered",
  PriceLower: "Price lower than ordered",
  DifferentPack: "Billed as a different pack",
};

/** Higher prices and over-charging are the ones worth a phone call. */
export const flagColours: Readonly<Record<InvoiceMatchFlag, "error" | "info" | "warning">> = {
  NotInvoiced: "info",
  InvoicedMoreThanReceived: "error",
  InvoicedMoreThanOrdered: "error",
  PriceHigher: "error",
  PriceLower: "info",
  DifferentPack: "warning",
};

const TYPES: readonly InvoiceMediaType[] = ["image/jpeg", "image/png", "application/pdf"];

export const INVOICE_FILE_ACCEPT = "image/jpeg,image/png,application/pdf";

/** Long enough to read small print on an A4 page, short enough to keep the upload and the AI bill small. */
const PHOTO_LONG_EDGE = 2_600;

/*
 * A photograph is redrawn on a canvas before it leaves the device. That is what
 * removes where and when it was taken (a phone's EXIF), bakes the phone's
 * rotation into the pixels, and keeps the upload small. A PDF is sent as it is.
 */
const redrawPhoto = async (file: File): Promise<Blob> => {
  if (typeof createImageBitmap !== "function") {
    throw new Error("This browser cannot prepare a photo. Add the invoice as a PDF instead.");
  }
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, PHOTO_LONG_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("That photo could not be prepared.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.9),
    );
    if (blob === null) throw new Error("That photo could not be prepared.");
    return blob;
  } finally {
    bitmap.close();
  }
};

const toBase64 = (blob: Blob): Promise<string> =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("error", () => reject(new Error("That file could not be read.")));
    reader.addEventListener("load", () => {
      const value = typeof reader.result === "string" ? reader.result : "";
      const contentBase64 = value.split(",", 2)[1] ?? "";
      if (contentBase64.length === 0) reject(new Error("That file could not be read."));
      else resolve(contentBase64);
    });
    reader.readAsDataURL(blob);
  });

export async function readInvoiceFile(
  file: File,
  prepare: (photo: File) => Promise<Blob> = redrawPhoto,
): Promise<InvoiceUploadRequest> {
  const mediaType = TYPES.find((candidate) => candidate === file.type);
  if (mediaType === undefined) {
    throw new Error("Choose a photo (JPEG or PNG) or a PDF.");
  }
  if (file.size < 1 || file.size > MAX_INVOICE_BYTES) {
    throw new Error("The file must be no bigger than 10 MB.");
  }
  if (mediaType === "application/pdf") {
    return { originalFileName: file.name, mediaType, contentBase64: await toBase64(file) };
  }
  const redrawn = await prepare(file);
  if (redrawn.size > MAX_INVOICE_BYTES) {
    throw new Error("That photo is still too large after it was reduced. Try a smaller one.");
  }
  return {
    originalFileName: file.name,
    mediaType: "image/jpeg",
    contentBase64: await toBase64(redrawn),
  };
}

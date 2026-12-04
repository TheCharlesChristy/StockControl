import { MAX_AI_IMAGE_BYTES, type AiImageInput } from "@stockcontrol/contracts";

const LONGEST_SIDE = 2_000;

function load(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.addEventListener("load", () => {
      URL.revokeObjectURL(url);
      resolve(image);
    });
    image.addEventListener("error", () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file could not be read as a picture."));
    });
    image.src = url;
  });
}

/**
 * Turns a photograph into a JPEG small enough to send.
 *
 * A phone photo is routinely over the limit, and a delivery note is legible
 * at two thousand pixels, so shrinking it here keeps the request inside the
 * server's cap and keeps the provider bill down. It is re-drawn onto a canvas,
 * which also drops the location and device details held in a photo's metadata.
 */
export async function prepareAiImage(file: File): Promise<AiImageInput> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Choose a photo of the delivery note.");
  }
  const image = await load(file);
  const scale = Math.min(1, LONGEST_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error("That photo could not be prepared.");
  }
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  for (const quality of [0.85, 0.7, 0.5]) {
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const base64 = dataUrl.split(",", 2)[1] ?? "";
    if (base64.length > 0 && (base64.length * 3) / 4 <= MAX_AI_IMAGE_BYTES) {
      return { mediaType: "image/jpeg", base64 };
    }
  }
  throw new Error("That photo is too large to send. Try a smaller one.");
}

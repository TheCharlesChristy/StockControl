import {
  MAX_AI_IMAGES,
  MAX_AI_IMAGE_BYTES,
  type AiImageInput,
  type DeliveryNoteLineView,
  type DeliveryNoteScanResponse,
} from "@stockcontrol/contracts";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";

import type { AiActor, AiGateway } from "./ai-gateway";
import { loadCatalogue, type CatalogueEntry } from "./ai-data";
import {
  SAFETY_RULE,
  askForJson,
  compactCode,
  jaccard,
  readNullableString,
  readString,
  requireInput,
  tokensOf,
  unusableAnswer,
} from "./ai-support";
import { decodeImage } from "../media/image-validation";

const MAX_LINES = 80;
const MATCH_THRESHOLD = 0.5;
/** The best name match must beat the runner-up by this much, or it is not offered. */
const MATCH_MARGIN = 0.1;
const MAX_CATALOGUE = 5_000;

const SYSTEM_PROMPT = [
  "You read photographs of a supplier delivery note or invoice for a plumbing and heating firm.",
  "Extract the supplier name, the document's own reference number, and every goods line.",
  "For each line give the description exactly as printed, the quantity delivered as a number, the unit if one is printed, and the supplier's product or part code if one is printed.",
  "Use null for anything not legible. Never guess a quantity or a code.",
  "Ignore prices, totals, VAT, delivery charges and addresses.",
  "Respond with JSON matching the schema only.",
  SAFETY_RULE,
].join(" ");

const SCHEMA = {
  name: "delivery_note",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["supplier", "reference", "lines"],
    properties: {
      supplier: { type: ["string", "null"] },
      reference: { type: ["string", "null"] },
      lines: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["description", "quantity", "unit", "partNumber"],
          properties: {
            description: { type: "string" },
            quantity: { type: ["number", "null"] },
            unit: { type: ["string", "null"] },
            partNumber: { type: ["string", "null"] },
          },
        },
      },
    },
  },
} as const;

/*
 * The model reads the paper; this function, not the model, decides which
 * catalogue item a line is. Matching is done on codes first, then on names, and
 * stays silent when it is not clearly one item — a wrong match that is
 * accepted without a second look puts stock on the wrong shelf, where a missing
 * one just asks the person to choose.
 */
export const matchLine = (
  line: { readonly description: string; readonly partNumber: string | null },
  entries: readonly CatalogueEntry[],
): CatalogueEntry | null => {
  if (line.partNumber !== null) {
    const code = compactCode(line.partNumber);
    if (code.length >= 3) {
      const byCode = entries.filter((entry) =>
        [entry.partNumber, entry.reference, entry.barcode].some(
          (candidate) => candidate !== null && compactCode(candidate) === code,
        ),
      );
      if (byCode.length === 1) return byCode[0] ?? null;
    }
  }

  const wanted = tokensOf(line.description);
  let best: { readonly entry: CatalogueEntry; readonly score: number } | undefined;
  let runnerUp = 0;
  for (const entry of entries) {
    const score = jaccard(wanted, tokensOf(entry.name));
    if (best === undefined || score > best.score) {
      runnerUp = best?.score ?? 0;
      best = { entry, score };
    } else if (score > runnerUp) {
      runnerUp = score;
    }
  }
  return best !== undefined &&
    best.score >= MATCH_THRESHOLD &&
    best.score - runnerUp >= MATCH_MARGIN
    ? best.entry
    : null;
};

export class DeliveryNoteService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly gateway: AiGateway,
  ) {}

  public async scan(
    actor: AiActor,
    images: readonly AiImageInput[],
  ): Promise<DeliveryNoteScanResponse> {
    if (images.length === 0 || images.length > MAX_AI_IMAGES) {
      throw requireInput(
        "images",
        `Add between 1 and ${String(MAX_AI_IMAGES)} photographs of the delivery note.`,
      );
    }
    // Checked before anything is sent: the bytes must be an image of a sane
    // size, not whatever the browser claimed.
    for (const image of images) {
      try {
        decodeImage(
          {
            originalFileName: "delivery-note",
            mediaType: image.mediaType,
            contentBase64: image.base64,
          },
          MAX_AI_IMAGE_BYTES,
        );
      } catch {
        throw requireInput(
          "images",
          "One of the photographs is not a usable picture. Take it again and try once more.",
        );
      }
    }

    return this.gateway.press(actor, "delivery_note_scan", async (press) => {
      const answer = await askForJson(press, {
        maxOutputTokens: 3_000,
        responseSchema: SCHEMA,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: images.map((image) => ({
              type: "image_url" as const,
              image_url: {
                url: `data:${image.mediaType};base64,${image.base64}`,
                detail: "high" as const,
              },
            })),
          },
        ],
      });
      if (!Array.isArray(answer.lines)) throw unusableAnswer();

      const catalogue = await loadCatalogue(this.database, MAX_CATALOGUE);
      const lines: DeliveryNoteLineView[] = [];
      for (const entry of (answer.lines as unknown[]).slice(0, MAX_LINES)) {
        if (typeof entry !== "object" || entry === null) continue;
        const raw = entry as Record<string, unknown>;
        const description = readString(raw.description, 200);
        if (description.length === 0) continue;
        const partNumber = readNullableString(raw.partNumber, 60);
        const matched = matchLine({ description, partNumber }, catalogue.entries);
        lines.push({
          description,
          quantity:
            typeof raw.quantity === "number" && Number.isFinite(raw.quantity) && raw.quantity > 0
              ? Math.round(raw.quantity * 1_000) / 1_000
              : null,
          unit: readNullableString(raw.unit, 20),
          partNumber,
          match:
            matched === null
              ? null
              : {
                  itemId: matched.id,
                  reference: matched.reference,
                  name: matched.name,
                  unit: matched.unit,
                },
        });
      }

      return {
        supplier: readNullableString(answer.supplier, 120),
        reference: readNullableString(answer.reference, 60),
        lines,
        cost: press.cost(),
      };
    });
  }
}

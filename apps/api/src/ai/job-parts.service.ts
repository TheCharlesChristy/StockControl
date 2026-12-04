import type { JobPartView, JobPartsResponse } from "@stockcontrol/contracts";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";

import type { AiGateway, AiActor } from "./ai-gateway";
import { loadCatalogue } from "./ai-data";
import {
  SAFETY_RULE,
  askForJson,
  readIndex,
  readPositiveNumber,
  readString,
  requireInput,
  sanitise,
  unusableAnswer,
} from "./ai-support";

export const MAX_CATALOGUE_ITEMS_SENT = 1_500;
const MAX_PARTS = 40;

const SYSTEM_PROMPT = [
  "You help a plumbing and heating firm work out which stock items a job needs.",
  "You are given a description of the job and a numbered catalogue of what the firm stocks.",
  "Choose only items from the catalogue, by their number n, with a sensible whole or fractional quantity in the item's own unit.",
  "Give each a short reason in plain English that a stockroom person would use.",
  "List anything the job clearly needs that is not in the catalogue in notInCatalogue.",
  "Do not pad the list: leave out anything you are not reasonably sure the job needs.",
  "Respond with JSON matching the schema only.",
  SAFETY_RULE,
].join(" ");

const SCHEMA = {
  name: "job_parts",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["summary", "parts", "notInCatalogue"],
    properties: {
      summary: { type: "string" },
      parts: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["n", "quantity", "reason"],
          properties: {
            n: { type: "integer" },
            quantity: { type: "number" },
            reason: { type: "string" },
          },
        },
      },
      notInCatalogue: { type: "array", items: { type: "string" } },
    },
  },
} as const;

export class JobPartsService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly gateway: AiGateway,
  ) {}

  public async suggest(actor: AiActor, rawDescription: string): Promise<JobPartsResponse> {
    const description = sanitise(rawDescription, 2_000);
    if (description.length < 5) {
      throw requireInput("description", "Describe the job in a few words first.");
    }

    return this.gateway.press(actor, "job_parts_list", async (press) => {
      const catalogue = await loadCatalogue(this.database, MAX_CATALOGUE_ITEMS_SENT);
      if (catalogue.entries.length === 0) {
        throw requireInput(
          "description",
          "There are no items in the catalogue to choose from yet.",
        );
      }

      const answer = await askForJson(press, {
        maxOutputTokens: 2_000,
        responseSchema: SCHEMA,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: JSON.stringify({
              job: description,
              catalogue: catalogue.entries.map((entry, index) => ({
                n: index + 1,
                name: sanitise(entry.name, 120),
                unit: sanitise(entry.unit, 20),
              })),
            }),
          },
        ],
      });

      if (!Array.isArray(answer.parts) || !Array.isArray(answer.notInCatalogue)) {
        throw unusableAnswer();
      }

      const chosen = new Set<number>();
      const parts: JobPartView[] = [];
      for (const entry of (answer.parts as unknown[]).slice(0, MAX_PARTS)) {
        if (typeof entry !== "object" || entry === null) continue;
        const raw = entry as Record<string, unknown>;
        const n = readIndex(raw.n, catalogue.entries.length);
        const quantity = readPositiveNumber(raw.quantity, 100_000);
        // An index the model invented, or a repeat of one it already gave, is
        // dropped rather than guessed at: only what the catalogue holds is shown.
        if (n === null || quantity === null || chosen.has(n)) continue;
        const item = catalogue.entries[n - 1];
        if (item === undefined) continue;
        chosen.add(n);
        parts.push({
          itemId: item.id,
          reference: item.reference,
          name: item.name,
          unit: item.unit,
          quantity,
          reason: readString(raw.reason, 200),
          availableQuantity: item.available,
        });
      }

      return {
        summary: readString(answer.summary, 400),
        parts,
        notInCatalogue: (answer.notInCatalogue as unknown[])
          .map((text) => readString(text, 120))
          .filter((text) => text.length > 0)
          .slice(0, 20),
        cost: press.cost(),
      };
    });
  }
}

import type {
  DuplicateFinderResponse,
  DuplicateGroupView,
  ItemSuggestionResponse,
} from "@stockcontrol/contracts";
import { resourceUnavailable } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";

import type { AiActor, AiGateway } from "./ai-gateway";
import { loadCatalogue, type CatalogueEntry } from "./ai-data";
import {
  SAFETY_RULE,
  askForJson,
  compactCode,
  jaccard,
  readIndex,
  readString,
  sanitise,
  tokensOf,
  unusableAnswer,
} from "./ai-support";

const SCHEMA_SUGGEST = {
  name: "item_suggestion",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["name", "unit", "reason"],
    properties: {
      name: { type: "string" },
      unit: { type: "string" },
      reason: { type: "string" },
    },
  },
} as const;

const SUGGEST_PROMPT = [
  "You tidy the name of one stock item for a plumbing and heating firm so it is easy to find on a shelf list.",
  "Keep every fact already in the name, such as size, material, finish and brand, and fix only spelling, spacing, capitalisation, order and obvious abbreviations.",
  "Put the size first when it is part of the name, for example sizes before the fitting type.",
  "Never add a brand, size, material or part number that is not already given.",
  "Keep the unit unless it is clearly a typo.",
  "Say in one short sentence what you changed, or that nothing needed changing.",
  "Respond with JSON matching the schema only.",
  SAFETY_RULE,
].join(" ");

/** Two items this alike are worth asking about; anything less is not worth the tokens. */
const NAME_SIMILARITY = 0.6;
const MAX_GROUPS = 40;
const MAX_GROUP_SIZE = 6;
const MAX_ITEMS_COMPARED = 2_000;

/** Groups of items that share a part number or barcode, or whose names are very alike. */
export const findLookAlikes = (
  entries: readonly CatalogueEntry[],
): readonly (readonly CatalogueEntry[])[] => {
  const parent = entries.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root] as number;
    parent[index] = root;
    return root;
  };
  const join = (a: number, b: number): void => {
    parent[find(a)] = find(b);
  };

  const byCode = new Map<string, number>();
  const tokens = entries.map((entry) => tokensOf(entry.name));
  const byToken = new Map<string, number[]>();

  entries.forEach((entry, index) => {
    for (const code of [entry.partNumber, entry.barcode]) {
      if (code === null) continue;
      const key = compactCode(code);
      if (key.length < 4) continue;
      const seen = byCode.get(key);
      if (seen === undefined) byCode.set(key, index);
      else join(seen, index);
    }
    for (const token of tokens[index] ?? []) {
      const bucket = byToken.get(token) ?? [];
      bucket.push(index);
      byToken.set(token, bucket);
    }
  });

  // Only compare items that share a token, and skip tokens so common they
  // would turn this into a comparison of everything with everything.
  for (const bucket of byToken.values()) {
    if (bucket.length < 2 || bucket.length > 60) continue;
    for (let i = 0; i < bucket.length; i += 1) {
      for (let j = i + 1; j < bucket.length; j += 1) {
        const a = bucket[i] as number;
        const b = bucket[j] as number;
        if (find(a) === find(b)) continue;
        if (jaccard(tokens[a] ?? new Set(), tokens[b] ?? new Set()) >= NAME_SIMILARITY) join(a, b);
      }
    }
  }

  const groups = new Map<number, CatalogueEntry[]>();
  entries.forEach((entry, index) => {
    const root = find(index);
    groups.set(root, [...(groups.get(root) ?? []), entry]);
  });
  return [...groups.values()].filter((group) => group.length >= 2);
};

const SCHEMA_DUPLICATES = {
  name: "duplicates",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["groups"],
    properties: {
      groups: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["g", "sameThing", "reason"],
          properties: {
            g: { type: "integer" },
            sameThing: { type: "boolean" },
            reason: { type: "string" },
          },
        },
      },
    },
  },
} as const;

const DUPLICATES_PROMPT = [
  "You help a plumbing and heating firm find stock items that are the same thing entered twice.",
  "You are given numbered groups of items whose names or codes look alike.",
  "For each group say whether every item in it is genuinely the same product (sameThing true), or whether they differ in size, rating, material, finish or brand (false).",
  "Different sizes are different products. When unsure, say false.",
  "Give a one-sentence reason in plain English.",
  "Respond with JSON matching the schema only.",
  SAFETY_RULE,
].join(" ");

export class ItemTidyService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly gateway: AiGateway,
  ) {}

  public async suggestForItem(actor: AiActor, itemId: string): Promise<ItemSuggestionResponse> {
    const item = await this.database
      .withSchema("stockcontrol")
      .selectFrom("items")
      .select(["id", "name", "unit", "part_number"])
      .where("id", "=", itemId)
      .executeTakeFirst();
    if (item === undefined) {
      throw new ApplicationFailureException(
        resourceUnavailable({ detail: "That item was not found." }),
      );
    }

    return this.gateway.press(actor, "item_suggest", async (press) => {
      const answer = await askForJson(press, {
        maxOutputTokens: 400,
        responseSchema: SCHEMA_SUGGEST,
        messages: [
          { role: "system", content: SUGGEST_PROMPT },
          {
            role: "user",
            content: JSON.stringify({
              name: sanitise(item.name, 160),
              unit: sanitise(item.unit, 30),
              partNumber: item.part_number === null ? null : sanitise(item.part_number, 80),
            }),
          },
        ],
      });

      const name = readString(answer.name, 120);
      const unit = readString(answer.unit, 20);
      if (name.length === 0 || unit.length === 0) throw unusableAnswer();

      return {
        itemId: item.id,
        current: { name: item.name, unit: item.unit, partNumber: item.part_number },
        suggested: {
          name,
          unit,
          // Never taken from the model: a part number it produced would be a
          // guess, and a wrong code costs more to find than a blank one.
          partNumber: item.part_number,
        },
        reason: readString(answer.reason, 200),
        cost: press.cost(),
      };
    });
  }

  public async findDuplicates(actor: AiActor): Promise<DuplicateFinderResponse> {
    return this.gateway.press(actor, "duplicate_finder", async (press) => {
      const catalogue = await loadCatalogue(this.database, MAX_ITEMS_COMPARED);
      const groups = findLookAlikes(catalogue.entries)
        .map((group) => group.slice(0, MAX_GROUP_SIZE))
        .slice(0, MAX_GROUPS);

      if (groups.length === 0) {
        return { groups: [], itemsCompared: catalogue.entries.length, cost: press.cost() };
      }

      const answer = await askForJson(press, {
        maxOutputTokens: 2_000,
        responseSchema: SCHEMA_DUPLICATES,
        messages: [
          { role: "system", content: DUPLICATES_PROMPT },
          {
            role: "user",
            content: JSON.stringify({
              groups: groups.map((group, index) => ({
                g: index + 1,
                items: group.map((entry) => ({
                  name: sanitise(entry.name, 120),
                  unit: sanitise(entry.unit, 20),
                  partNumber: entry.partNumber === null ? null : sanitise(entry.partNumber, 60),
                })),
              })),
            }),
          },
        ],
      });
      if (!Array.isArray(answer.groups)) throw unusableAnswer();

      const confirmed = new Map<number, string>();
      for (const entry of answer.groups as unknown[]) {
        if (typeof entry !== "object" || entry === null) continue;
        const raw = entry as Record<string, unknown>;
        const g = readIndex(raw.g, groups.length);
        if (g !== null && raw.sameThing === true) confirmed.set(g, readString(raw.reason, 200));
      }

      const result: DuplicateGroupView[] = [];
      groups.forEach((group, index) => {
        const reason = confirmed.get(index + 1);
        if (reason === undefined) return;
        result.push({
          reason,
          items: group.map((entry) => ({
            itemId: entry.id,
            reference: entry.reference,
            name: entry.name,
            unit: entry.unit,
            onHand: entry.onHand,
          })),
        });
      });

      return { groups: result, itemsCompared: catalogue.entries.length, cost: press.cost() };
    });
  }
}

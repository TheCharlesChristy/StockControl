import {
  reorderUrgencies,
  type ReorderResponse,
  type ReorderSuggestionView,
  type ReorderUrgency,
} from "@stockcontrol/contracts";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";

import type { AiActor, AiGateway } from "./ai-gateway";
import { loadCatalogue, loadUsage, type CatalogueEntry } from "./ai-data";
import {
  SAFETY_RULE,
  askForJson,
  readIndex,
  readString,
  sanitise,
  unusableAnswer,
} from "./ai-support";

const USAGE_DAYS = 90;
const MAX_CANDIDATES = 60;
/** Items with this many days of stock or fewer are worth a look even without a threshold. */
const COVER_DAYS_TO_WATCH = 30;

interface Candidate {
  readonly entry: CatalogueEntry;
  readonly used: number;
  readonly coverDays: number | null;
  readonly belowThreshold: boolean;
}

/*
 * The shortlist is worked out here, for free, from the ledger. Only the short
 * list is sent, so the provider is paid to explain and prioritise a few dozen
 * items rather than to read the whole catalogue, and a stockroom with nothing
 * running short is told so without a call being made at all.
 */
export const shortlist = (
  entries: readonly CatalogueEntry[],
  usage: ReadonlyMap<string, number>,
): readonly Candidate[] =>
  entries
    .map((entry): Candidate => {
      const used = usage.get(entry.id) ?? 0;
      const perDay = used / USAGE_DAYS;
      return {
        entry,
        used,
        coverDays: perDay > 0 ? Math.max(0, entry.available) / perDay : null,
        belowThreshold:
          entry.lowStockThreshold !== null && entry.available <= entry.lowStockThreshold,
      };
    })
    .filter(
      (candidate) =>
        candidate.belowThreshold ||
        (candidate.coverDays !== null && candidate.coverDays <= COVER_DAYS_TO_WATCH),
    )
    .sort(
      (a, b) =>
        Number(b.belowThreshold) - Number(a.belowThreshold) ||
        (a.coverDays ?? Number.POSITIVE_INFINITY) - (b.coverDays ?? Number.POSITIVE_INFINITY),
    )
    .slice(0, MAX_CANDIDATES);

const SYSTEM_PROMPT = [
  "You help a plumbing and heating firm decide what stock to reorder this week.",
  "You are given a numbered shortlist of items that are low or running down fast, with what is available now, the low-stock threshold if one is set, and how much was used in the last 90 days.",
  "For each item worth ordering give a suggestedQuantity in the item's own unit, an urgency of Now, Soon or Watch, and a short reason a stockroom person would understand.",
  "Base quantities on the usage figures, aiming for roughly a month of cover above the threshold, and never suggest ordering more than three months of use.",
  "Leave out an item if ordering it does not look necessary.",
  "Give a summary of one or two plain sentences.",
  "Respond with JSON matching the schema only.",
  SAFETY_RULE,
].join(" ");

const SCHEMA = {
  name: "reorder",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["summary", "suggestions"],
    properties: {
      summary: { type: "string" },
      suggestions: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["n", "suggestedQuantity", "urgency", "reason"],
          properties: {
            n: { type: "integer" },
            suggestedQuantity: { type: "number" },
            urgency: { type: "string", enum: reorderUrgencies },
            reason: { type: "string" },
          },
        },
      },
    },
  },
} as const;

export class ReorderService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly gateway: AiGateway,
    private readonly now: () => Date = () => new Date(),
  ) {}

  public async suggest(actor: AiActor): Promise<ReorderResponse> {
    return this.gateway.press(actor, "reorder_summary", async (press) => {
      const [catalogue, usage] = await Promise.all([
        loadCatalogue(this.database, Number.MAX_SAFE_INTEGER),
        loadUsage(this.database, USAGE_DAYS, this.now()),
      ]);
      const candidates = shortlist(catalogue.entries, usage);

      if (candidates.length === 0) {
        return {
          summary:
            "Nothing looks short: no item is below its low-stock level or on course to run out within a month.",
          suggestions: [],
          cost: press.cost(),
        };
      }

      const answer = await askForJson(press, {
        maxOutputTokens: 2_500,
        responseSchema: SCHEMA,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: JSON.stringify({
              items: candidates.map((candidate, index) => ({
                n: index + 1,
                name: sanitise(candidate.entry.name, 120),
                unit: sanitise(candidate.entry.unit, 20),
                available: candidate.entry.available,
                lowStockThreshold: candidate.entry.lowStockThreshold,
                usedLast90Days: candidate.used,
              })),
            }),
          },
        ],
      });

      if (!Array.isArray(answer.suggestions)) throw unusableAnswer();

      const seen = new Set<number>();
      const suggestions: ReorderSuggestionView[] = [];
      for (const entry of answer.suggestions as unknown[]) {
        if (typeof entry !== "object" || entry === null) continue;
        const raw = entry as Record<string, unknown>;
        const n = readIndex(raw.n, candidates.length);
        const quantity = raw.suggestedQuantity;
        const urgency = reorderUrgencies.find((value) => value === raw.urgency);
        if (
          n === null ||
          seen.has(n) ||
          urgency === undefined ||
          typeof quantity !== "number" ||
          !Number.isFinite(quantity) ||
          quantity < 0
        ) {
          continue;
        }
        const candidate = candidates[n - 1];
        if (candidate === undefined) continue;
        seen.add(n);
        suggestions.push({
          itemId: candidate.entry.id,
          reference: candidate.entry.reference,
          name: candidate.entry.name,
          unit: candidate.entry.unit,
          onHand: candidate.entry.available,
          lowStockThreshold: candidate.entry.lowStockThreshold,
          usedLast90Days: candidate.used,
          suggestedQuantity: Math.round(quantity * 1_000) / 1_000,
          urgency: urgency satisfies ReorderUrgency,
          reason: readString(raw.reason, 200),
        });
      }

      return { summary: readString(answer.summary, 400), suggestions, cost: press.cost() };
    });
  }
}

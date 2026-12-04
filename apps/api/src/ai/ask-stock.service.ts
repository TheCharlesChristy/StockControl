import type { Kysely } from "kysely";

import type { AskStockResponse } from "@stockcontrol/contracts";
import type { AiMessage, AiToolDefinition } from "@stockcontrol/platform-ai";
import type { StockControlDatabase } from "@stockcontrol/platform-database";

import type { AiActor, AiGateway } from "./ai-gateway";
import { loadCatalogue, loadUsage, type CatalogueEntry } from "./ai-data";
import { SAFETY_RULE, isRecord, requireInput, sanitise, unusableAnswer } from "./ai-support";

/** One press may make this many provider calls, the last of which must be the answer. */
export const MAX_CALLS_PER_QUESTION = 4;
const MAX_RESULTS = 15;
const MAX_CATALOGUE = 5_000;

const SYSTEM_PROMPT = [
  "You answer questions from a plumbing and heating firm's stockroom staff about their own stock, using only the tools provided.",
  "The tools are read-only and return live figures; call them rather than guessing, and quote numbers exactly as returned.",
  "Items are identified by their reference. If a tool returns nothing, say so plainly.",
  "Answer in two to five short plain-English sentences, with the unit next to each quantity.",
  "If the question is not about this stock, say you can only answer questions about it.",
  SAFETY_RULE,
].join(" ");

const TOOLS: readonly AiToolDefinition[] = [
  {
    name: "search_items",
    description:
      "Find catalogue items by words in their name, reference or part number. Returns at most 15, each with stock figures.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["query"],
      properties: { query: { type: "string" } },
    },
  },
  {
    name: "low_stock",
    description: "List items that are at or below their low-stock threshold, most short first.",
    parameters: { type: "object", additionalProperties: false, properties: {} },
  },
  {
    name: "recent_use",
    description:
      "How much of an item left the stores, by issue or collection, over the last N days (1 to 365).",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["reference", "days"],
      properties: { reference: { type: "string" }, days: { type: "integer" } },
    },
  },
];

const describeItem = (entry: CatalogueEntry): Record<string, unknown> => ({
  reference: entry.reference,
  name: sanitise(entry.name, 120),
  unit: sanitise(entry.unit, 20),
  onHand: entry.onHand,
  availableInStores: entry.available,
  lowStockThreshold: entry.lowStockThreshold,
});

export class AskStockService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly gateway: AiGateway,
    private readonly now: () => Date = () => new Date(),
  ) {}

  public async ask(actor: AiActor, rawQuestion: string): Promise<AskStockResponse> {
    const question = sanitise(rawQuestion, 500);
    if (question.length < 3) throw requireInput("question", "Type your question first.");

    return this.gateway.press(actor, "ask_stock", async (press) => {
      const catalogue = (await loadCatalogue(this.database, MAX_CATALOGUE)).entries;
      const messages: AiMessage[] = [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify({ question }) },
      ];

      for (let call = 1; call <= MAX_CALLS_PER_QUESTION; call += 1) {
        // The last call is offered no tools, so the question always ends in an
        // answer rather than in a fifth request nobody agreed to pay for.
        const final = call === MAX_CALLS_PER_QUESTION;
        const response = await press.call({
          maxOutputTokens: 800,
          messages,
          ...(final ? {} : { tools: TOOLS }),
        });

        if (response.toolCalls.length === 0) {
          if (response.text === null || response.text.trim().length === 0) throw unusableAnswer();
          return { answer: sanitise(response.text, 1_500), cost: press.cost() };
        }

        messages.push({
          role: "assistant",
          content: response.text,
          tool_calls: response.toolCalls,
        });
        for (const toolCall of response.toolCalls) {
          messages.push({
            role: "tool",
            tool_call_id: toolCall.id,
            content: JSON.stringify(
              await this.runTool(toolCall.function.name, toolCall.function.arguments, catalogue),
            ),
          });
        }
      }
      throw unusableAnswer();
    });
  }

  private async runTool(
    name: string,
    rawArguments: string,
    catalogue: readonly CatalogueEntry[],
  ): Promise<unknown> {
    let args: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(rawArguments);
      if (isRecord(parsed)) args = parsed;
    } catch {
      return { error: "The arguments were not valid JSON." };
    }

    if (name === "search_items") {
      const words = sanitise(typeof args.query === "string" ? args.query : "", 100)
        .toLowerCase()
        .split(" ")
        .filter((word) => word.length > 0);
      if (words.length === 0) return { error: "Give at least one word to search for." };
      const matches = catalogue.filter((entry) => {
        const haystack = `${entry.name} ${entry.reference} ${entry.partNumber ?? ""}`.toLowerCase();
        return words.every((word) => haystack.includes(word));
      });
      return {
        items: matches.slice(0, MAX_RESULTS).map(describeItem),
        totalMatches: matches.length,
      };
    }

    if (name === "low_stock") {
      const low = catalogue
        .filter(
          (entry) => entry.lowStockThreshold !== null && entry.available <= entry.lowStockThreshold,
        )
        .sort(
          (a, b) =>
            a.available - (a.lowStockThreshold ?? 0) - (b.available - (b.lowStockThreshold ?? 0)),
        );
      return { items: low.slice(0, MAX_RESULTS).map(describeItem), totalLow: low.length };
    }

    if (name === "recent_use") {
      const entry = catalogue.find(
        (candidate) =>
          typeof args.reference === "string" &&
          candidate.reference.toLowerCase() === args.reference.trim().toLowerCase(),
      );
      if (entry === undefined) return { error: "No item has that reference." };
      const days =
        typeof args.days === "number" && Number.isInteger(args.days)
          ? Math.min(365, Math.max(1, args.days))
          : 30;
      const usage = await loadUsage(this.database, days, this.now());
      return {
        reference: entry.reference,
        days,
        used: usage.get(entry.id) ?? 0,
        unit: sanitise(entry.unit, 20),
      };
    }

    return { error: "There is no such tool." };
  }
}

import { randomUUID } from "node:crypto";

import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ApplicationFailureException } from "@stockcontrol/platform";
import {
  AiClient,
  createKyselyAiUsageLedger,
  type AiConfiguration,
} from "@stockcontrol/platform-ai";
import {
  createMigratorDatabase,
  createRuntimeDatabase,
  databaseRoleFromConnectionString,
  loadMigratorDatabaseConfiguration,
  loadRuntimeDatabaseConfiguration,
  runMigrations,
  type StockControlDatabase,
} from "@stockcontrol/platform-database";

import { AiGateway } from "../src/ai/ai-gateway";
import { AskStockService } from "../src/ai/ask-stock.service";
import { DeliveryNoteService } from "../src/ai/delivery-note.service";
import { ItemTidyService } from "../src/ai/item-tidy.service";
import { JobPartsService } from "../src/ai/job-parts.service";
import { ReorderService } from "../src/ai/reorder.service";

const SCHEMA = "stockcontrol" as const;

// A real 1x1 PNG, because the delivery note route checks the bytes are a picture.
const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

type Body = {
  messages: { role: string; content: unknown; tool_calls?: unknown }[];
  tools?: unknown;
};

/** Pulls the JSON the feature put in the first user message. */
const userJson = (body: Body): Record<string, unknown> => {
  const message = body.messages.find((candidate) => candidate.role === "user");
  return JSON.parse(message?.content as string) as Record<string, unknown>;
};

const completion = (
  content: unknown,
  usage = { prompt_tokens: 1_000, completion_tokens: 100 },
): Response =>
  new Response(
    JSON.stringify({
      choices: [
        {
          finish_reason: "stop",
          message:
            typeof content === "string" || content === null
              ? { content }
              : { content: JSON.stringify(content) },
        },
      ],
      usage,
    }),
    { status: 200, headers: { "x-request-id": "req_integration" } },
  );

describe.sequential("the AI features against a real database", () => {
  let migrator: Kysely<StockControlDatabase>;
  let database: Kysely<StockControlDatabase>;
  let handler: (body: Body) => Response = () => completion({});
  let calls: Body[] = [];

  const userId = randomUUID();
  const actor = { id: userId };
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const storeId = randomUUID();
  const items = {
    elbow: {
      id: randomUUID(),
      reference: `ZZ${tag}-1`,
      name: `ZZ${tag} Copper elbow 22mm`,
      part: `EL-${tag}-22`,
    },
    twin: {
      id: randomUUID(),
      reference: `ZZ${tag}-2`,
      name: `ZZ${tag} copper elbow 22 mm`,
      part: null,
    },
    valve: {
      id: randomUUID(),
      reference: `ZZ${tag}-3`,
      name: `ZZ${tag} Isolating valve 15mm`,
      part: null,
    },
  };

  const configuration: AiConfiguration = {
    baseUrl: "https://api.example.com/v1",
    apiKey: "sk-test",
    model: "gpt-6.1-terra",
    timeoutMilliseconds: 5_000,
    monthlyBudgetMicroUsd: undefined,
    rateOverride: undefined,
  };

  let gateway: AiGateway;
  const make = (): {
    jobParts: JobPartsService;
    reorder: ReorderService;
    tidy: ItemTidyService;
    delivery: DeliveryNoteService;
    ask: AskStockService;
  } => ({
    jobParts: new JobPartsService(database, gateway),
    reorder: new ReorderService(database, gateway),
    tidy: new ItemTidyService(database, gateway),
    delivery: new DeliveryNoteService(database, gateway),
    ask: new AskStockService(database, gateway),
  });

  const indexOf = (list: unknown, name: string): number =>
    (list as { n: number; name: string }[]).find((entry) => entry.name === name)?.n ?? -1;

  beforeAll(async () => {
    const runtimeConfiguration = loadRuntimeDatabaseConfiguration();
    migrator = createMigratorDatabase(loadMigratorDatabaseConfiguration());
    await runMigrations(migrator, {
      runtimeRole: databaseRoleFromConnectionString(runtimeConfiguration.connectionString),
    });
    database = createRuntimeDatabase(runtimeConfiguration);

    const db = migrator.withSchema(SCHEMA);
    await db
      .insertInto("users")
      .values({
        id: userId,
        username: `ai.features.${userId.slice(0, 12)}`,
        email: "ai.features@example.invalid",
        display_name: "AI features fixture",
        role: "Office",
        password_hash: "scrypt$not-a-real-hash",
      })
      .execute();
    await db
      .insertInto("locations")
      .values({ id: storeId, code: `ZZ${tag}-STORE`, name: `ZZ${tag} store`, kind: "Store" })
      .execute();
    for (const [key, item] of Object.entries(items)) {
      await db
        .insertInto("items")
        .values({
          id: item.id,
          reference: item.reference,
          name: item.name,
          unit: "each",
          part_number: item.part,
          // The elbow is below its threshold; the others have none.
          low_stock_threshold: key === "elbow" ? "20" : null,
        })
        .execute();
      await db
        .insertInto("stock_levels")
        .values({
          id: randomUUID(),
          item_id: item.id,
          location_id: storeId,
          quantity: key === "elbow" ? "5" : "40",
        })
        .execute();
    }
    // The elbow is used steadily, so it is also running down on usage.
    await db
      .insertInto("transactions")
      .values({
        id: randomUUID(),
        kind: "Issue",
        item_id: items.elbow.id,
        quantity: "90",
        from_location_id: storeId,
        to_location_id: null,
        job_id: null,
        reservation_id: null,
        reason: null,
        actor_user_id: userId,
      })
      .execute();

    gateway = new AiGateway(
      new AiClient(
        configuration,
        createKyselyAiUsageLedger(database),
        { log: () => undefined },
        (_url, init) => {
          const body = JSON.parse(init.body as string) as Body;
          calls.push(body);
          return Promise.resolve(handler(body));
        },
      ),
    );
  });

  afterAll(async () => {
    const db = migrator.withSchema(SCHEMA);
    await db.deleteFrom("ai_usage_events").where("actor_user_id", "=", userId).execute();
    await db.deleteFrom("transactions").where("actor_user_id", "=", userId).execute();
    for (const item of Object.values(items)) {
      await db.deleteFrom("stock_levels").where("item_id", "=", item.id).execute();
      await db.deleteFrom("items").where("id", "=", item.id).execute();
    }
    await db.deleteFrom("locations").where("id", "=", storeId).execute();
    await db.deleteFrom("users").where("id", "=", userId).execute();
    await database.destroy();
    await migrator.destroy();
  });

  const reset = (next: (body: Body) => Response): void => {
    handler = next;
    calls = [];
  };

  // Pressing the next button must not be blocked by the per-minute limit that
  // exists to stop a runaway loop; each test is one person's single press.
  const fresh = (): void => {
    gateway = new AiGateway((gateway as unknown as { client: AiClient }).client);
  };

  it("suggests job parts only from the catalogue, drops invented ones, and records the spend", async () => {
    fresh();
    reset((body) => {
      const catalogue = userJson(body).catalogue;
      return completion({
        summary: "Two elbows and a valve.",
        parts: [
          { n: indexOf(catalogue, items.elbow.name), quantity: 4, reason: "Two joints per run" },
          { n: indexOf(catalogue, items.elbow.name), quantity: 9, reason: "Repeated" },
          { n: 9_999_999, quantity: 1, reason: "Invented" },
          { n: indexOf(catalogue, items.valve.name), quantity: -2, reason: "Negative" },
        ],
        notInCatalogue: ["Flue extension", ""],
      });
    });

    const result = await make().jobParts.suggest(
      actor,
      "Replace a combi boiler and reconnect pipework",
    );

    expect(result.parts).toEqual([
      expect.objectContaining({ itemId: items.elbow.id, quantity: 4, availableQuantity: 5 }),
    ]);
    expect(result.notInCatalogue).toEqual(["Flue extension"]);
    expect(result.cost).toMatchObject({ calls: 1, priced: true });
    expect(result.cost.estimatedCostUsd).toBeGreaterThan(0);

    const recorded = await migrator
      .withSchema(SCHEMA)
      .selectFrom("ai_usage_events")
      .selectAll()
      .where("actor_user_id", "=", userId)
      .where("feature", "=", "job_parts_list")
      .execute();
    expect(recorded).toEqual([
      expect.objectContaining({
        outcome: "succeeded",
        model: "gpt-6.1-terra",
        provider_host: "api.example.com",
        input_tokens: 1_000,
        output_tokens: 100,
        request_id: "req_integration",
      }),
    ]);
  });

  it("does not send the job to the provider when there is nothing to describe", async () => {
    fresh();
    reset(() => completion({}));
    await expect(make().jobParts.suggest(actor, "  hi ")).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    expect(calls).toEqual([]);
  });

  it("explains reordering from the ledger and keeps only well-formed suggestions", async () => {
    fresh();
    reset((body) => {
      const list = userJson(body).items;
      return completion({
        summary: "Elbows are short.",
        suggestions: [
          {
            n: indexOf(list, items.elbow.name),
            suggestedQuantity: 60,
            urgency: "Now",
            reason: "Below its level",
          },
          {
            n: indexOf(list, items.elbow.name),
            suggestedQuantity: 1,
            urgency: "Soon",
            reason: "Repeat",
          },
          { n: 0, suggestedQuantity: 1, urgency: "Now", reason: "Bad index" },
          {
            n: indexOf(list, items.elbow.name) + 0,
            suggestedQuantity: -3,
            urgency: "Now",
            reason: "Negative",
          },
        ],
      });
    });

    const result = await make().reorder.suggest(actor);

    expect(result.suggestions).toEqual([
      expect.objectContaining({
        itemId: items.elbow.id,
        suggestedQuantity: 60,
        urgency: "Now",
        usedLast90Days: 90,
        lowStockThreshold: 20,
        onHand: 5,
      }),
    ]);
    // The shortlist, not the whole catalogue, is what was sent.
    const sent = userJson(calls[0] as Body).items as { name: string }[];
    expect(sent.map((entry) => entry.name)).toContain(items.elbow.name);
    expect(sent.map((entry) => entry.name)).not.toContain(items.valve.name);
  });

  it("confirms duplicates the model agrees are the same product, and only those", async () => {
    fresh();
    reset((body) => {
      const groups = userJson(body).groups as { g: number; items: { name: string }[] }[];
      const ours = groups.find((group) =>
        group.items.some((entry) => entry.name === items.elbow.name),
      );
      return completion({
        groups: [
          { g: ours?.g ?? -1, sameThing: true, reason: "Same elbow, spaced differently" },
          ...groups
            .filter((group) => group !== ours)
            .map((group) => ({ g: group.g, sameThing: false, reason: "Different" })),
        ],
      });
    });

    const result = await make().tidy.findDuplicates(actor);

    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]?.items.map((entry) => entry.itemId).sort()).toEqual(
      [items.elbow.id, items.twin.id].sort(),
    );
  });

  it("reads a delivery note and matches lines to the catalogue itself", async () => {
    fresh();
    reset(() =>
      completion({
        supplier: "Plumb Supplies Ltd",
        reference: "DN-1042",
        lines: [
          {
            description: "22mm copper elbow",
            quantity: 50,
            unit: "box",
            partNumber: items.elbow.part,
          },
          { description: "Radiator bleed key", quantity: 12, unit: null, partNumber: null },
          { description: "", quantity: 1, unit: null, partNumber: null },
          { description: "Odd quantity", quantity: -4, unit: null, partNumber: null },
        ],
      }),
    );

    const result = await make().delivery.scan(actor, [{ mediaType: "image/png", base64: PNG_1X1 }]);

    expect(result.supplier).toBe("Plumb Supplies Ltd");
    expect(result.lines).toHaveLength(3);
    expect(result.lines[0]?.match?.itemId).toBe(items.elbow.id);
    expect(result.lines[1]).toMatchObject({ match: null, quantity: 12 });
    expect(result.lines[2]).toMatchObject({ quantity: null });
    const content = (calls[0] as Body).messages[1]?.content as { type: string }[];
    expect(content[0]?.type).toBe("image_url");
  });

  // The bytes must be a picture before anything is sent anywhere.
  it("refuses an image that is not a picture, before calling the provider", async () => {
    fresh();
    reset(() => completion({}));
    await expect(
      make().delivery.scan(actor, [
        { mediaType: "image/png", base64: Buffer.from("not an image").toString("base64") },
      ]),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
    await expect(make().delivery.scan(actor, [])).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    expect(calls).toEqual([]);
  });

  it("tidies one item and never takes a part number from the model", async () => {
    fresh();
    reset(() =>
      completion({ name: `ZZ${tag} Copper Elbow 22mm`, unit: "each", reason: "Capitalised" }),
    );

    const result = await make().tidy.suggestForItem(actor, items.elbow.id);

    expect(result.suggested).toEqual({
      name: `ZZ${tag} Copper Elbow 22mm`,
      unit: "each",
      partNumber: items.elbow.part,
    });
    await expect(make().tidy.suggestForItem(actor, randomUUID())).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
  });

  it("answers a question by calling read-only tools, then stops asking for tools on the last call", async () => {
    fresh();
    let round = 0;
    reset((body) => {
      round += 1;
      if (round === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: "tool_calls",
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: "c1",
                      type: "function",
                      function: {
                        name: "search_items",
                        arguments: JSON.stringify({ query: `zz${tag} elbow` }),
                      },
                    },
                    {
                      id: "c2",
                      type: "function",
                      function: {
                        name: "recent_use",
                        arguments: JSON.stringify({ reference: items.elbow.reference, days: 90 }),
                      },
                    },
                    {
                      id: "c3",
                      type: "function",
                      function: { name: "delete_everything", arguments: "{}" },
                    },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 500, completion_tokens: 50 },
          }),
          { status: 200 },
        );
      }
      const toolMessages = body.messages.filter((message) => message.role === "tool");
      return completion(`Found ${String(toolMessages.length)} tool results.`);
    });

    const result = await make().ask.ask(
      actor,
      "How many copper elbows do we have, and how fast do they go?",
    );

    expect(result.answer).toBe("Found 3 tool results.");
    expect(result.cost.calls).toBe(2);
    const secondRound = (calls[1] as Body).messages.filter((message) => message.role === "tool");
    const search = JSON.parse(secondRound[0]?.content as string) as {
      items: { reference: string }[];
    };
    expect(search.items.map((entry) => entry.reference)).toEqual(
      expect.arrayContaining([items.elbow.reference, items.twin.reference]),
    );
    expect(JSON.parse(secondRound[1]?.content as string)).toMatchObject({ used: 90, days: 90 });
    expect(JSON.parse(secondRound[2]?.content as string)).toEqual({
      error: "There is no such tool.",
    });
  });

  // A model that keeps asking for tools must not turn one press into an open-ended bill.
  it("never makes more than four calls for one question", async () => {
    fresh();
    reset((body) =>
      body.tools === undefined
        ? completion("Here is what I could find.")
        : new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: null,
                    tool_calls: [
                      {
                        id: "c",
                        type: "function",
                        function: { name: "low_stock", arguments: "{}" },
                      },
                    ],
                  },
                },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 1 },
            }),
            { status: 200 },
          ),
    );

    const result = await make().ask.ask(actor, "What is low?");

    expect(calls).toHaveLength(4);
    expect(calls.slice(0, 3).every((body) => body.tools !== undefined)).toBe(true);
    expect((calls[3] as Body).tools).toBeUndefined();
    expect(result.cost.calls).toBe(4);
  });

  it("records a failed attempt against the person who pressed, with no tokens", async () => {
    fresh();
    reset(() => new Response("{}", { status: 500 }));
    await expect(make().reorder.suggest(actor)).rejects.toMatchObject({
      failure: { code: "ai.provider_refused" },
    });
    const rows = await migrator
      .withSchema(SCHEMA)
      .selectFrom("ai_usage_events")
      .select(["outcome", "input_tokens"])
      .where("actor_user_id", "=", userId)
      .where("feature", "=", "reorder_summary")
      .orderBy("occurred_at", "desc")
      .execute();
    expect(rows[0]).toEqual({ outcome: "failed", input_tokens: 0 });
  });
});

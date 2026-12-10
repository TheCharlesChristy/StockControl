import { randomUUID } from "node:crypto";

import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import {
  createMigratorDatabase,
  loadMigrationDatabaseRoles,
  loadMigratorDatabaseConfiguration,
  runMigrations,
  STOCKCONTROL_SCHEMA,
  type StockControlDatabase,
} from "@stockcontrol/platform-database";
import type { AssistantStreamEvent } from "@stockcontrol/contracts";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hashPassword } from "../../src/auth/password";
import { createApiApplication } from "../../src/bootstrap";
import {
  startFakeProvider,
  type FakeProvider,
  type FakeScript,
  type FakeTurn,
} from "../support/fake-responses-provider";

/*
 * The assistant against a real PostgreSQL and a stand-in provider that speaks
 * the Responses API's streaming format. What is under test is the
 * application's half: that the tools run as the signed-in person, that a
 * proposed change is only a proposal, that Confirm runs it exactly once, that
 * nothing leaks between people, and that every call is on the ledger.
 */

const PASSWORD = "integration-password";
const SUFFIX = randomUUID().slice(0, 8);

interface Person {
  readonly id: string;
  readonly cookie: string;
}

describe.sequential("the assistant", () => {
  let app: NestFastifyApplication;
  let migrator: Kysely<StockControlDatabase>;
  let provider: FakeProvider;
  let script: FakeScript = () => ({ text: "No script set." });
  const people: Record<"alice" | "bob" | "carol" | "dave" | "erin" | "frank" | "engineer", Person> =
    {
      alice: { id: "", cookie: "" },
      bob: { id: "", cookie: "" },
      carol: { id: "", cookie: "" },
      dave: { id: "", cookie: "" },
      erin: { id: "", cookie: "" },
      frank: { id: "", cookie: "" },
      engineer: { id: "", cookie: "" },
    };
  const item = { id: randomUUID(), reference: `AST-${SUFFIX}-ELB`, name: `Elbow 22mm ${SUFFIX}` };
  const store = { id: randomUUID(), code: `AST-${SUFFIX}-S`, name: `Test store ${SUFFIX}` };
  const van = { id: randomUUID(), code: `AST-${SUFFIX}-V`, name: `Test van ${SUFFIX}` };

  const db = (): ReturnType<Kysely<StockControlDatabase>["withSchema"]> =>
    migrator.withSchema(STOCKCONTROL_SCHEMA);

  const createUser = async (
    key: keyof typeof people,
    role: "Office" | "Engineer",
  ): Promise<void> => {
    const username = `ast.${key}.${SUFFIX}`;
    const id = randomUUID();
    await db()
      .insertInto("users")
      .values({
        id,
        username,
        email: `${username}@example.invalid`,
        display_name: `Assistant ${key}`,
        role,
        password_hash: await hashPassword(PASSWORD),
        is_active: true,
      })
      .execute();
    const signIn = await app.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: { username, password: PASSWORD },
    });
    const cookie = signIn.cookies.find((candidate) => candidate.name === "stockcontrol.session");
    people[key] = { id, cookie: `stockcontrol.session=${cookie?.value ?? ""}` };
  };

  beforeAll(async () => {
    provider = await startFakeProvider((call) => script(call));
    process.env["AI_API_URL"] = provider.url;
    process.env["AI_API_KEY"] = "sk-test-not-real";
    process.env["AI_MODEL"] = "gpt-6.1-terra";

    const configuration = loadMigratorDatabaseConfiguration();
    const { runtimeRole } = loadMigrationDatabaseRoles(process.env, configuration.connectionString);
    migrator = createMigratorDatabase(configuration);
    await runMigrations(migrator, { runtimeRole });
    app = await createApiApplication();
    await Promise.all([
      createUser("alice", "Office"),
      createUser("bob", "Office"),
      createUser("carol", "Office"),
      createUser("dave", "Office"),
      createUser("erin", "Office"),
      createUser("frank", "Office"),
      createUser("engineer", "Engineer"),
    ]);
    await db()
      .insertInto("items")
      .values({ ...item, unit: "each", low_stock_threshold: "5" })
      .execute();
    await db()
      .insertInto("locations")
      .values([
        { ...store, kind: "Store" },
        { ...van, kind: "Store" },
      ])
      .execute();
    await db()
      .insertInto("stock_levels")
      .values({ id: randomUUID(), item_id: item.id, location_id: store.id, quantity: "40" })
      .execute();
  });

  afterAll(async () => {
    const ids = Object.values(people).map((person) => person.id);
    await db().deleteFrom("stock_recognition_sessions").where("actor_user_id", "in", ids).execute();
    await db().deleteFrom("stock_capture_batches").where("actor_user_id", "in", ids).execute();
    await db().deleteFrom("assistant_actions").where("user_id", "in", ids).execute();
    await db()
      .deleteFrom("assistant_messages")
      .where(
        "conversation_id",
        "in",
        db().selectFrom("assistant_conversations").select("id").where("user_id", "in", ids),
      )
      .execute();
    await db().deleteFrom("assistant_conversations").where("user_id", "in", ids).execute();
    await db().deleteFrom("ai_usage_events").where("actor_user_id", "in", ids).execute();
    await db().deleteFrom("transactions").where("item_id", "=", item.id).execute();
    await db().deleteFrom("stock_levels").where("item_id", "=", item.id).execute();
    await db().deleteFrom("items").where("id", "=", item.id).execute();
    await db().deleteFrom("locations").where("id", "in", [store.id, van.id]).execute();
    await db().deleteFrom("security_events").where("user_id", "in", ids).execute();
    await db().deleteFrom("audit_events").where("actor_user_id", "in", ids).execute();
    await db().deleteFrom("sessions").where("user_id", "in", ids).execute();
    await db().deleteFrom("alert_preferences").execute();
    await db().deleteFrom("alerts").execute();
    await db().deleteFrom("users").where("id", "in", ids).execute();
    // The browser-disconnect test left a keep-alive connection open.
    app.getHttpServer().closeAllConnections();
    await app.close();
    await provider.close();
    delete process.env["AI_API_URL"];
    delete process.env["AI_API_KEY"];
    delete process.env["AI_MODEL"];
    await migrator.destroy();
  });

  const parseEvents = (payload: string): AssistantStreamEvent[] =>
    payload
      .split("\n\n")
      .map((block) => block.split("\n").find((line) => line.startsWith("data: ")))
      .filter((line): line is string => line !== undefined)
      .map((line) => JSON.parse(line.slice(6)) as AssistantStreamEvent);

  const send = async (
    who: Person,
    payload: Record<string, unknown>,
  ): Promise<{
    readonly status: number;
    readonly events: AssistantStreamEvent[];
    readonly raw: string;
  }> => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/assistant/messages",
      headers: { cookie: who.cookie },
      payload,
    });
    return {
      status: response.statusCode,
      events: response.statusCode === 200 ? parseEvents(response.body) : [],
      raw: response.body,
    };
  };

  const doneOf = (
    events: readonly AssistantStreamEvent[],
  ): Extract<AssistantStreamEvent, { type: "done" }> =>
    events.find((event) => event.type === "done") as Extract<
      AssistantStreamEvent,
      { type: "done" }
    >;

  const quantityIn = async (locationId: string): Promise<number> =>
    Number(
      (
        await db()
          .selectFrom("stock_levels")
          .select("quantity")
          .where("item_id", "=", item.id)
          .where("location_id", "=", locationId)
          .executeTakeFirst()
      )?.quantity ?? 0,
    );

  const proposeTransfer =
    (quantity: string): FakeScript =>
    (call) =>
      call.toolResults.length === 0
        ? {
            text: "I'll set that up.",
            toolCalls: [
              {
                name: "transfer_stock",
                arguments: {
                  itemId: item.id,
                  fromLocationId: store.id,
                  toLocationId: van.id,
                  quantity,
                },
              },
            ],
          }
        : { text: "That move is waiting for you to confirm it." };

  it("answers “What is in the inventory?” from the stock record, not from a keyword match", async () => {
    // The first version searched the catalogue for the literal word "inventory"
    // and told the user nothing matched. A broad question must start from an
    // overview, and the answer must be built from what the tool returned.
    script = (call) => {
      if (call.toolResults.length === 0) {
        return { toolCalls: [{ name: "stock_overview", arguments: {} }] };
      }
      const overview = call.toolResults[0] as { activeItems: number; itemsWithStock: number };
      return {
        text: `You have ${String(overview.activeItems)} active items and ${String(overview.itemsWithStock)} are in stock.`,
      };
    };

    const result = await send(people.alice, { text: "What is in the inventory?" });

    expect(result.status).toBe(200);
    const done = doneOf(result.events);
    expect(done.message.text).toMatch(/You have \d+ active items and \d+ are in stock\./u);
    expect(done.message.steps).toEqual([
      expect.objectContaining({ label: "Stock overview", status: "done" }),
    ]);
    expect(result.events.some((event) => event.type === "text")).toBe(true);
    expect(done.message.cost).toMatchObject({ calls: 2, priced: true });
    expect(done.message.cost?.estimatedCostUsd).toBeGreaterThan(0);

    // The tool list the model saw is the role's, and holds change tools that
    // only propose.
    expect(provider.calls.at(-2)?.toolNames).toEqual(
      expect.arrayContaining(["stock_overview", "search_items", "transfer_stock"]),
    );
    const usage = await db()
      .selectFrom("ai_usage_events")
      .select(["feature", "outcome"])
      .where("actor_user_id", "=", people.alice.id)
      .execute();
    expect(usage).toEqual([
      { feature: "assistant_chat", outcome: "succeeded" },
      { feature: "assistant_chat", outcome: "succeeded" },
    ]);
  });

  it("finds an item by words in any order, which the old literal search could not", async () => {
    script = (call) =>
      call.toolResults.length === 0
        ? { toolCalls: [{ name: "search_items", arguments: { search: `22mm elbow ${SUFFIX}` } }] }
        : {
            text: `Found ${String(
              (call.toolResults[0] as { rows: unknown[] }).rows.length,
            )} matching item.`,
          };

    const result = await send(people.bob, { text: "How many 22mm elbows do we have?" });

    expect(doneOf(result.events).message.text).toBe("Found 1 matching item.");
  });

  it("does not move stock when the model proposes a change, and moves it once on Confirm", async () => {
    script = proposeTransfer("6");

    const result = await send(people.carol, { text: "Move 6 elbows to the van" });
    const done = doneOf(result.events);

    expect(done.message.actions).toHaveLength(1);
    const action = done.message.actions[0];
    expect(action).toMatchObject({ status: "Pending", outcome: null });
    expect(action?.summary).toBe(
      `Move 6 each of ${item.name} (${item.reference}) from ${store.name} to ${van.name}`,
    );
    expect(done.message.steps).toEqual([
      expect.objectContaining({ status: "awaiting_confirmation" }),
    ]);
    expect(await quantityIn(store.id)).toBe(40);
    expect(await quantityIn(van.id)).toBe(0);

    const confirm = (): ReturnType<NestFastifyApplication["inject"]> =>
      app.inject({
        method: "POST",
        url: `/api/v1/assistant/actions/${action?.id ?? ""}/confirm`,
        headers: { cookie: people.carol.cookie },
      });
    // A double click must not move 12.
    const [first, second] = await Promise.all([confirm(), confirm()]);

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ status: "Confirmed" });
    expect(second.json()).toMatchObject({ status: "Confirmed" });
    expect(await quantityIn(store.id)).toBe(34);
    expect(await quantityIn(van.id)).toBe(6);

    const movements = await db()
      .selectFrom("transactions")
      .select(["kind", "actor_user_id"])
      .where("item_id", "=", item.id)
      .where("kind", "=", "Transfer")
      .execute();
    expect(movements).toEqual([{ kind: "Transfer", actor_user_id: people.carol.id }]);

    // Confirming costs nothing: no provider call came of it.
    const callsBefore = provider.calls.length;
    await confirm();
    expect(provider.calls.length).toBe(callsBefore);

    // And the reloaded conversation shows the outcome on the card.
    const reloaded = await app.inject({
      method: "GET",
      url: `/api/v1/assistant/conversations/${done.message.id === "" ? "" : (result.events.find((e) => e.type === "conversation") as { conversation: { id: string } }).conversation.id}`,
      headers: { cookie: people.carol.cookie },
    });
    const messages = reloaded.json().messages;
    expect(messages[1]?.actions[0]).toMatchObject({ status: "Confirmed" });
    expect(messages[1]?.actions[0]?.outcome).toMatch(/^Done\./u);
  });

  it("changes nothing when the person cancels, and says so", async () => {
    script = proposeTransfer("3");
    const done = doneOf((await send(people.dave, { text: "Move 3 to the van" })).events);
    const action = done.message.actions[0];
    const before = await quantityIn(store.id);

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/assistant/actions/${action?.id ?? ""}/cancel`,
      headers: { cookie: people.dave.cookie },
    });

    expect(response.json()).toMatchObject({ status: "Cancelled" });
    expect(await quantityIn(store.id)).toBe(before);
    // A cancelled card cannot be confirmed afterwards.
    const late = await app.inject({
      method: "POST",
      url: `/api/v1/assistant/actions/${action?.id ?? ""}/confirm`,
      headers: { cookie: people.dave.cookie },
    });
    expect(late.json()).toMatchObject({ status: "Cancelled" });
    expect(await quantityIn(store.id)).toBe(before);
  });

  it("lets a proposal lapse after fifteen minutes rather than run it late", async () => {
    script = proposeTransfer("2");
    const done = doneOf((await send(people.dave, { text: "Move 2 to the van" })).events);
    const action = done.message.actions[0];
    await db()
      .updateTable("assistant_actions")
      .set({ expires_at: new Date(Date.now() - 1_000) } as never)
      .where("id", "=", action?.id ?? "")
      .execute();
    const before = await quantityIn(store.id);

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/assistant/actions/${action?.id ?? ""}/confirm`,
      headers: { cookie: people.dave.cookie },
    });

    expect(response.json()).toMatchObject({ status: "Expired" });
    expect(await quantityIn(store.id)).toBe(before);
  });

  it("reports a change that cannot be made, without half making it", async () => {
    script = proposeTransfer("9999");
    const done = doneOf((await send(people.erin, { text: "Move 9999 to the van" })).events);
    const before = [await quantityIn(store.id), await quantityIn(van.id)];

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/assistant/actions/${done.message.actions[0]?.id ?? ""}/confirm`,
      headers: { cookie: people.erin.cookie },
    });

    expect(response.json()).toMatchObject({ status: "Failed" });
    expect(response.json().outcome).toMatch(/^That did not go through/u);
    expect([await quantityIn(store.id), await quantityIn(van.id)]).toEqual(before);
  });

  it("tells the model when its arguments were wrong so it can correct them", async () => {
    // A model that writes a quantity of "lots" gets the validator's plain
    // sentence back in the same turn and tries again, rather than the turn dying.
    script = (call) => {
      if (call.toolResults.length === 0) {
        return {
          toolCalls: [
            {
              name: "receive_stock",
              arguments: { itemId: item.id, locationId: store.id, quantity: "lots" },
            },
          ],
        };
      }
      if (call.toolResults.length === 1) {
        expect(call.toolResults[0]).toMatchObject({ error: expect.stringContaining("quantity") });
        return {
          toolCalls: [
            {
              name: "receive_stock",
              arguments: { itemId: item.id, locationId: store.id, quantity: 5 },
            },
          ],
        };
      }
      return { text: "Proposed." };
    };

    const done = doneOf((await send(people.bob, { text: "Book in some elbows" })).events);

    expect(done.message.steps.map((step) => step.status)).toEqual([
      "failed",
      "awaiting_confirmation",
    ]);
    expect(done.message.actions[0]?.summary).toContain("Receive 5 each of");
  });

  describe("the review queue lookup", () => {
    const askAboutTheQueue: FakeScript = (call) =>
      call.toolResults.length === 0
        ? { toolCalls: [{ name: "review_queue", arguments: {} }] }
        : { text: `Looked: ${JSON.stringify(call.toolResults[0])}` };

    beforeAll(async () => {
      const batchId = randomUUID();
      await db()
        .insertInto("stock_capture_batches")
        .values({ id: batchId, actor_user_id: people.frank.id, request_hash: "a".repeat(64) })
        .execute();
      for (const status of [
        "ReviewReady",
        "ReviewReady",
        "Fusing",
        "Failed",
        "Committed",
      ] as const) {
        await db()
          .insertInto("stock_recognition_sessions")
          .values({
            id: randomUUID(),
            batch_id: batchId,
            actor_user_id: people.frank.id,
            request_hash: randomUUID().replaceAll("-", "").repeat(2),
            status,
            photo_count: 1,
            expires_at: new Date(Date.now() + 86_400_000),
          })
          .execute();
      }
    });

    /*
     * The queue is a person's own, so what the assistant says about it must be
     * theirs too, and counts only: no photograph, no name, no id.
     */
    it("tells a person how many of their own photographed items are waiting", async () => {
      process.env["STOCK_CAPTURE_ENABLED"] = "true";
      try {
        script = askAboutTheQueue;
        const done = doneOf(
          (await send(people.frank, { text: "Anything waiting for me?" })).events,
        );

        expect(done.message.steps).toEqual([
          expect.objectContaining({ label: "Goods in", status: "done" }),
        ]);
        expect(done.message.text).toContain('{"ready":2,"working":1,"stuck":1}');

        script = askAboutTheQueue;
        const other = doneOf(
          (await send(people.alice, { text: "Anything waiting for me?" })).events,
        );
        expect(other.message.text).toContain('{"ready":0,"working":0,"stuck":0}');
      } finally {
        delete process.env["STOCK_CAPTURE_ENABLED"];
      }
    });

    it("has the Assistant propose and save editable fields only on an owned ready receipt", async () => {
      process.env["STOCK_CAPTURE_ENABLED"] = "true";
      const session = await db()
        .selectFrom("stock_recognition_sessions")
        .select("id")
        .where("actor_user_id", "=", people.frank.id)
        .where("status", "=", "ReviewReady")
        .executeTakeFirstOrThrow();
      const fields = { name: "Brass coupling", partNumber: "CC22" };
      const load = (): Promise<{
        status: string;
        review_suggestion: unknown;
        committed_item_id: string | null;
      }> =>
        db()
          .selectFrom("stock_recognition_sessions")
          .select(["status", "review_suggestion", "committed_item_id"])
          .where("id", "=", session.id)
          .executeTakeFirstOrThrow();
      try {
        script = (call) =>
          call.toolResults.length === 0
            ? { toolCalls: [{ name: "list_receipt_reviews", arguments: {} }] }
            : call.toolResults.length === 1
              ? {
                  toolCalls: [
                    {
                      name: "suggest_receipt_details",
                      arguments: { drafts: [{ sessionId: session.id, suggestion: fields }] },
                    },
                  ],
                }
              : { text: "Proposed a receipt suggestion." };
        const propose = async (who: Person) => {
          const response = doneOf(
            (await send(who, { text: "Fill in the product details in my review queue" })).events,
          );
          const id = response.message.actions[0]?.id;
          expect(id).toBeDefined();
          return () =>
            app.inject({
              method: "POST",
              url: `/api/v1/assistant/actions/${id ?? ""}/confirm`,
              headers: { cookie: who.cookie },
            });
        };
        const confirmWrongUser = await propose(people.alice);
        const denied = await confirmWrongUser();
        expect(denied.json()).toMatchObject({ status: "Failed" });
        expect((await load()).review_suggestion).toBeNull();

        const confirmOwner = await propose(people.frank);
        expect((await load()).review_suggestion).toBeNull();
        const approved = await confirmOwner();
        expect(approved.json()).toMatchObject({ status: "Confirmed" });
        expect(await load()).toMatchObject({
          status: "ReviewReady",
          review_suggestion: fields,
          committed_item_id: null,
        });
      } finally {
        delete process.env["STOCK_CAPTURE_ENABLED"];
      }
    });

    it("is not there to be asked when stock capture is off, even if the model names it", async () => {
      script = askAboutTheQueue;
      const done = doneOf((await send(people.frank, { text: "Anything waiting for me?" })).events);

      expect(done.message.steps).toEqual([
        expect.objectContaining({ label: "A tool that is not available", status: "failed" }),
      ]);
      expect(provider.calls[0]?.toolNames).not.toContain("review_queue");
    });
  });

  it("forwards a photo to the provider and never keeps it", async () => {
    script = () => ({ text: "That looks like a delivery note." });
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from("not really an image but it has the signature"),
    ]).toString("base64");

    const result = await send(people.bob, {
      text: "What is this?",
      images: [{ mediaType: "image/png", base64: png }],
    });

    expect(result.status).toBe(200);
    const sent = provider.calls.at(-1)?.input.at(-1) as { content: { type: string }[] };
    expect(sent.content.map((part) => part.type)).toEqual(["input_text", "input_image"]);
    const stored = await db()
      .selectFrom("assistant_messages")
      .select(["body", "image_count"])
      .where("role", "=", "user")
      .where("body", "=", "What is this?")
      .executeTakeFirst();
    expect(stored).toEqual({ body: "What is this?", image_count: 1 });
    expect(
      JSON.stringify(await db().selectFrom("assistant_messages").selectAll().execute()),
    ).not.toContain(png.slice(0, 40));
  });

  it("refuses a file that is not the image it claims to be, before anything is sent", async () => {
    const before = provider.calls.length;

    const result = await send(people.bob, {
      text: "What is this?",
      images: [
        {
          mediaType: "image/jpeg",
          base64: Buffer.from("<script>alert(1)</script>").toString("base64"),
        },
      ],
    });

    expect(result.status).toBe(422);
    expect(provider.calls.length).toBe(before);
  });

  it("keeps a person's conversations to themselves", async () => {
    script = () => ({ text: "Hello." });
    const first = await send(people.alice, { text: "A private question" });
    const conversationId = (
      first.events.find((e) => e.type === "conversation") as { conversation: { id: string } }
    ).conversation.id;

    const asBob = await app.inject({
      method: "GET",
      url: `/api/v1/assistant/conversations/${conversationId}`,
      headers: { cookie: people.bob.cookie },
    });
    const deleteAsBob = await app.inject({
      method: "DELETE",
      url: `/api/v1/assistant/conversations/${conversationId}`,
      headers: { cookie: people.bob.cookie },
    });
    const continueAsBob = await send(people.bob, { text: "Hi", conversationId });
    const bobsList = await app.inject({
      method: "GET",
      url: "/api/v1/assistant/conversations",
      headers: { cookie: people.bob.cookie },
    });

    expect(asBob.statusCode).toBe(404);
    expect(deleteAsBob.statusCode).toBe(404);
    expect(continueAsBob.status).toBe(404);
    expect(JSON.stringify(bobsList.json())).not.toContain(conversationId);
  });

  it("continues a conversation with what was said before", async () => {
    script = (call) => ({
      text: `I can see ${String(call.input.filter((entry) => entry["role"] === "user" || entry["role"] === "assistant").length)} earlier lines.`,
    });
    const first = await send(people.alice, { text: "Remember the number 7" });
    const conversationId = (
      first.events.find((e) => e.type === "conversation") as { conversation: { id: string } }
    ).conversation.id;

    const second = await send(people.alice, { text: "What number?", conversationId });

    // user, assistant, then the new user message.
    expect(doneOf(second.events).message.text).toBe("I can see 3 earlier lines.");
  });

  it("deletes a conversation but keeps the record of a change it led to", async () => {
    script = proposeTransfer("1");
    const result = await send(people.erin, { text: "Move 1 to the van" });
    const conversationId = (
      result.events.find((e) => e.type === "conversation") as { conversation: { id: string } }
    ).conversation.id;
    const action = doneOf(result.events).message.actions[0];
    await app.inject({
      method: "POST",
      url: `/api/v1/assistant/actions/${action?.id ?? ""}/confirm`,
      headers: { cookie: people.erin.cookie },
    });

    const response = await app.inject({
      method: "DELETE",
      url: `/api/v1/assistant/conversations/${conversationId}`,
      headers: { cookie: people.erin.cookie },
    });

    expect(response.statusCode).toBe(204);
    const remaining = await db()
      .selectFrom("assistant_actions")
      .select(["status", "summary"])
      .where("id", "=", action?.id ?? "")
      .executeTakeFirst();
    expect(remaining?.status).toBe("Confirmed");
  });

  it("refuses an Engineer everything, because every message costs the business money", async () => {
    const asEngineer = (
      method: "GET" | "POST",
      url: string,
    ): ReturnType<NestFastifyApplication["inject"]> =>
      app.inject({
        method,
        url: `/api/v1/assistant/${url}`,
        headers: { cookie: people.engineer.cookie },
        ...(method === "POST" ? { payload: { text: "hi" } } : {}),
      });

    expect((await asEngineer("POST", "messages")).statusCode).toBe(403);
    expect((await asEngineer("GET", "conversations")).statusCode).toBe(403);
    expect((await asEngineer("POST", `actions/${randomUUID()}/confirm`)).statusCode).toBe(403);
  });

  it("has no GET that could start a paid call from a link preview or a refresh", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/assistant/messages",
      headers: { cookie: people.alice.cookie },
    });

    expect(response.statusCode).toBe(404);
  });

  it("refuses an empty message without calling the provider", async () => {
    const before = provider.calls.length;

    const result = await send(people.alice, { text: "   " });

    expect(result.status).toBe(422);
    expect(provider.calls.length).toBe(before);
  });

  it("says what went wrong when the provider refuses, and keeps nothing of a turn that never ran", async () => {
    script = (): FakeTurn => ({ httpStatus: 401 });
    const conversationsBefore = (
      await db()
        .selectFrom("assistant_conversations")
        .select("id")
        .where("user_id", "=", people.dave.id)
        .execute()
    ).length;

    const result = await send(people.dave, { text: "Anything" });

    expect(result.events).toEqual([
      expect.objectContaining({ type: "error", code: "ai.provider_refused" }),
    ]);
    expect(
      (
        await db()
          .selectFrom("assistant_conversations")
          .select("id")
          .where("user_id", "=", people.dave.id)
          .execute()
      ).length,
    ).toBe(conversationsBefore);
    const failed = await db()
      .selectFrom("ai_usage_events")
      .select("outcome")
      .where("actor_user_id", "=", people.dave.id)
      .where("outcome", "=", "failed")
      .execute();
    expect(failed.length).toBeGreaterThan(0);
  });

  it("stops the provider call when the browser goes away, and records that it was stopped", async () => {
    script = () => ({
      text: Array.from({ length: 200 }, (_, index) => `word${String(index)}`).join(" "),
      pieceDelayMs: 25,
    });
    await app.listen(0, "127.0.0.1");
    const address = app.getHttpServer().address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    const controller = new AbortController();

    const response = await fetch(`http://127.0.0.1:${String(port)}/api/v1/assistant/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: people.alice.cookie },
      body: JSON.stringify({ text: "Write a very long answer" }),
      signal: controller.signal,
    });
    const reader = response.body?.getReader();
    await reader?.read();
    controller.abort();

    // The server notices the closed connection and finishes the turn on its own.
    let stopped: { body: string; steps: unknown } | undefined;
    for (let attempt = 0; attempt < 60 && stopped === undefined; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      stopped = await db()
        .selectFrom("assistant_messages")
        .innerJoin(
          "assistant_conversations",
          "assistant_conversations.id",
          "assistant_messages.conversation_id",
        )
        .select(["assistant_messages.body as body", "assistant_messages.steps as steps"])
        .where("assistant_conversations.title", "=", "Write a very long answer")
        .where("assistant_messages.role", "=", "assistant")
        .executeTakeFirst();
    }
    expect(stopped).toBeDefined();
    expect(JSON.stringify(stopped?.steps)).toContain("Stopped");
  });
});

import { randomUUID } from "node:crypto";

import { sql, type Kysely, type Transaction } from "kysely";

import type {
  AssistantActionStatus,
  AssistantActionView,
  AssistantConversationSummary,
  AssistantMessageView,
  AssistantStepView,
} from "@stockcontrol/contracts";
import type { JsonObject, JsonValue, StockControlDatabase } from "@stockcontrol/platform-database";

const SCHEMA = "stockcontrol" as const;

type Database = Kysely<StockControlDatabase> | Transaction<StockControlDatabase>;

export interface ActionRow {
  readonly id: string;
  readonly userId: string;
  readonly toolName: string;
  readonly arguments: JsonObject;
  readonly summary: string;
  readonly status: AssistantActionStatus;
  readonly result: JsonObject | null;
  readonly expiresAt: Date;
}

export interface StoredMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly body: string;
  readonly steps: readonly AssistantStepView[];
  readonly imageCount: number;
  readonly costMicroUsd: number;
  readonly modelCalls: number;
  readonly priced: boolean;
  readonly createdAt: Date;
}

export const toActionView = (row: ActionRow, now: Date): AssistantActionView => {
  const [summary = "", ...details] = row.summary.split("\n");
  const lapsed = row.status === "Pending" && row.expiresAt.getTime() <= now.getTime();
  const status: AssistantActionStatus = lapsed ? "Expired" : row.status;
  const recorded = row.result?.["outcome"];
  return {
    id: row.id,
    summary,
    details,
    status,
    outcome:
      typeof recorded === "string"
        ? recorded
        : status === "Expired"
          ? "This was not confirmed in time, so nothing was changed. Ask again if you still want it."
          : null,
    expiresAt: row.expiresAt.toISOString(),
  };
};

export const toMessageView = (
  message: StoredMessage,
  actions: readonly AssistantActionView[],
): AssistantMessageView => ({
  id: message.id,
  role: message.role,
  text: message.body,
  steps: message.steps,
  actions,
  imageCount: message.imageCount,
  cost:
    message.role === "assistant"
      ? {
          estimatedCostUsd: message.costMicroUsd / 1_000_000,
          priced: message.priced,
          calls: message.modelCalls,
        }
      : null,
  createdAt: message.createdAt.toISOString(),
});

// Written only by this service, so the shape is ours; the column is untyped JSON.
const readSteps = (value: JsonValue): readonly AssistantStepView[] => {
  const steps: unknown = value;
  return Array.isArray(steps) ? (steps as AssistantStepView[]) : [];
};

/**
 * Every query here is keyed on the signed-in person. A conversation id from
 * somebody else is indistinguishable from one that does not exist, which is
 * deliberate: an Admin gets no way to read another person's chat by guessing.
 */
export class AssistantStore {
  public constructor(private readonly database: Kysely<StockControlDatabase>) {}

  private db(executor: Database = this.database): ReturnType<Database["withSchema"]> {
    return executor.withSchema(SCHEMA);
  }

  public async listConversations(
    userId: string,
    limit = 100,
  ): Promise<readonly AssistantConversationSummary[]> {
    const rows = await this.db()
      .selectFrom("assistant_conversations")
      .select(["id", "title", "updated_at"])
      .where("user_id", "=", userId)
      .orderBy("updated_at", "desc")
      .limit(limit)
      .execute();
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      updatedAt: row.updated_at.toISOString(),
    }));
  }

  public async findConversation(
    userId: string,
    id: string,
  ): Promise<AssistantConversationSummary | undefined> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(id)) {
      return undefined;
    }
    const row = await this.db()
      .selectFrom("assistant_conversations")
      .select(["id", "title", "updated_at"])
      .where("id", "=", id)
      .where("user_id", "=", userId)
      .executeTakeFirst();
    return row === undefined
      ? undefined
      : { id: row.id, title: row.title, updatedAt: row.updated_at.toISOString() };
  }

  public async messages(conversationId: string): Promise<readonly StoredMessage[]> {
    const rows = await this.db()
      .selectFrom("assistant_messages")
      .select([
        "id",
        "role",
        "body",
        "steps",
        "image_count",
        "cost_micro_usd",
        "model_calls",
        "priced",
        "created_at",
      ])
      .where("conversation_id", "=", conversationId)
      .orderBy("seq")
      .execute();
    return rows.map((row) => ({
      id: row.id,
      role: row.role,
      body: row.body,
      steps: readSteps(row.steps),
      imageCount: row.image_count,
      costMicroUsd: Number(row.cost_micro_usd),
      modelCalls: row.model_calls,
      priced: row.priced,
      createdAt: row.created_at,
    }));
  }

  public async actionsForMessages(
    userId: string,
    messageIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly ActionRow[]>> {
    if (messageIds.length === 0) return new Map();
    const rows = await this.db()
      .selectFrom("assistant_actions")
      .select([
        "id",
        "user_id",
        "message_id",
        "tool_name",
        "arguments",
        "summary",
        "status",
        "result",
        "expires_at",
      ])
      .where("user_id", "=", userId)
      .where("message_id", "in", [...messageIds])
      .orderBy("created_at")
      .execute();
    const byMessage = new Map<string, ActionRow[]>();
    for (const row of rows) {
      if (row.message_id === null) continue;
      const list = byMessage.get(row.message_id) ?? [];
      list.push(this.toActionRow(row));
      byMessage.set(row.message_id, list);
    }
    return byMessage;
  }

  private toActionRow(row: {
    id: string;
    user_id: string;
    tool_name: string;
    arguments: JsonObject;
    summary: string;
    status: AssistantActionStatus;
    result: JsonObject | null;
    expires_at: Date;
  }): ActionRow {
    return {
      id: row.id,
      userId: row.user_id,
      toolName: row.tool_name,
      arguments: row.arguments,
      summary: row.summary,
      status: row.status,
      result: row.result,
      expiresAt: row.expires_at,
    };
  }

  public async findAction(
    userId: string,
    id: string,
    executor: Database = this.database,
    lock = false,
  ): Promise<ActionRow | undefined> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(id)) {
      return undefined;
    }
    let query = this.db(executor)
      .selectFrom("assistant_actions")
      .select([
        "id",
        "user_id",
        "tool_name",
        "arguments",
        "summary",
        "status",
        "result",
        "expires_at",
      ])
      .where("id", "=", id)
      .where("user_id", "=", userId);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    return row === undefined ? undefined : this.toActionRow(row);
  }

  public async insertAction(input: {
    readonly userId: string;
    readonly conversationId: string;
    readonly messageId: string;
    readonly toolName: string;
    readonly arguments: JsonObject;
    readonly summary: string;
    readonly expiresAt: Date;
  }): Promise<string> {
    const id = randomUUID();
    await this.db()
      .insertInto("assistant_actions")
      .values({
        id,
        user_id: input.userId,
        conversation_id: input.conversationId,
        message_id: input.messageId,
        tool_name: input.toolName,
        arguments: JSON.stringify(input.arguments),
        summary: input.summary,
        status: "Pending",
        expires_at: input.expiresAt,
      })
      .execute();
    return id;
  }

  public async decideAction(
    id: string,
    status: Exclude<AssistantActionStatus, "Pending">,
    outcome: string,
    extra: { readonly failureCode?: string; readonly resultIds?: JsonObject } = {},
    executor: Database = this.database,
    now: Date = new Date(),
  ): Promise<void> {
    await this.db(executor)
      .updateTable("assistant_actions")
      .set({
        status,
        result: JSON.stringify({ outcome, ...extra.resultIds }),
        failure_code: extra.failureCode ?? null,
        decided_at: now,
      })
      .where("id", "=", id)
      .where("status", "=", "Pending")
      .execute();
  }

  public async insertTurn(input: {
    readonly conversationId: string;
    readonly isNew: boolean;
    readonly userId: string;
    readonly title: string;
    readonly user: { readonly id: string; readonly body: string; readonly imageCount: number };
    readonly assistant: {
      readonly id: string;
      readonly body: string;
      readonly steps: readonly AssistantStepView[];
      readonly costMicroUsd: number;
      readonly modelCalls: number;
      readonly priced: boolean;
    };
  }): Promise<void> {
    await this.database.transaction().execute(async (tx) => {
      const db = tx.withSchema(SCHEMA);
      if (input.isNew) {
        await db
          .insertInto("assistant_conversations")
          .values({ id: input.conversationId, user_id: input.userId, title: input.title })
          .execute();
      } else {
        await db
          .updateTable("assistant_conversations")
          .set({ updated_at: sql<Date>`now()` })
          .where("id", "=", input.conversationId)
          .execute();
      }
      const last = await db
        .selectFrom("assistant_messages")
        .select((eb) => eb.fn.max("seq").as("seq"))
        .where("conversation_id", "=", input.conversationId)
        .executeTakeFirst();
      const first = (last?.seq ?? 0) + 1;
      await db
        .insertInto("assistant_messages")
        .values([
          {
            id: input.user.id,
            conversation_id: input.conversationId,
            seq: first,
            role: "user",
            body: input.user.body,
            image_count: input.user.imageCount,
          },
          {
            id: input.assistant.id,
            conversation_id: input.conversationId,
            seq: first + 1,
            role: "assistant",
            body: input.assistant.body,
            steps: JSON.stringify(input.assistant.steps),
            cost_micro_usd: input.assistant.costMicroUsd,
            model_calls: input.assistant.modelCalls,
            priced: input.assistant.priced,
          },
        ])
        .execute();
    });
  }

  public async deleteConversation(userId: string, id: string): Promise<boolean> {
    return this.database.transaction().execute(async (tx) => {
      const db = tx.withSchema(SCHEMA);
      const owned = await db
        .selectFrom("assistant_conversations")
        .select("id")
        .where("id", "=", id)
        .where("user_id", "=", userId)
        .forUpdate()
        .executeTakeFirst();
      if (owned === undefined) return false;
      await db.deleteFrom("assistant_messages").where("conversation_id", "=", id).execute();
      await db.deleteFrom("assistant_conversations").where("id", "=", id).execute();
      return true;
    });
  }
}

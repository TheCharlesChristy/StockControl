import { randomUUID } from "node:crypto";

import {
  MAX_ASSISTANT_MESSAGE_CHARACTERS,
  resourceUnavailable,
  validationFailed,
  type AiImageInput,
  type AssistantActionView,
  type AssistantConversationView,
  type AssistantMessageView,
  type AssistantSendRequest,
  type AssistantStepView,
  type AssistantStreamEvent,
  type UserRole,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import {
  AiError,
  type AiContentPart,
  type AiMessage,
  type AiToolCall,
  type AiToolDefinition,
} from "@stockcontrol/platform-ai";
import type { JsonObject, StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";

import { aiFailureFor, type AiGateway, type AiPress } from "../ai/ai-gateway";
import { isRecord, sanitise } from "../ai/ai-support";
import { ToolValidationError } from "../integrations/mcp/mcp-tool-catalogue";
import {
  runWriteToolInTransaction,
  type ToolActor,
  type ToolRunnerServices,
} from "../integrations/mcp/mcp-tool-runner";
import { createChangeLookups, type ChangeLookups } from "./assistant-lookups";
import { systemPrompt } from "./assistant-prompt";
import { readImages } from "./assistant-images";
import { AssistantStore, toActionView, toMessageView, type StoredMessage } from "./assistant-store";
import {
  findAssistantTool,
  serialiseResult,
  toolsForRole,
  type AssistantTool,
} from "./assistant-tools";

/** Each model call inside one message. The last is offered no tools, so it must answer. */
export const MAX_MODEL_CALLS_PER_MESSAGE = 8;
export const MAX_PROPOSALS_PER_MESSAGE = 6;
export const ACTION_LIFETIME_MS = 15 * 60_000;
const MAX_OUTPUT_TOKENS = 4_000;
/** What of an earlier conversation is replayed to the provider, newest first. */
const HISTORY_MESSAGES = 30;
const HISTORY_CHARACTERS = 24_000;

export interface AssistantUser extends ToolActor {
  readonly displayName: string;
}

/** A message that has passed validation and is ready to run. */
export interface PreparedTurn {
  readonly user: AssistantUser;
  readonly conversationId: string;
  readonly isNew: boolean;
  readonly text: string;
  readonly images: readonly AiImageInput[];
  readonly history: readonly StoredMessage[];
}

const requireText = (value: unknown): string => {
  const text = typeof value === "string" ? sanitise(value, MAX_ASSISTANT_MESSAGE_CHARACTERS) : "";
  if (typeof value === "string" && value.length > MAX_ASSISTANT_MESSAGE_CHARACTERS) {
    throw new ApplicationFailureException(
      validationFailed({
        text: [`Keep your message under ${String(MAX_ASSISTANT_MESSAGE_CHARACTERS)} characters.`],
      }),
    );
  }
  return text;
};

const toModelTools = (tools: readonly AssistantTool[]): readonly AiToolDefinition[] =>
  tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  }));

const titleFrom = (text: string, hadImages: boolean): string => {
  const base = text.length > 0 ? text : hadImages ? "Photo" : "New chat";
  return base.length > 60 ? `${base.slice(0, 57).trimEnd()}…` : base;
};

export class AssistantService {
  private readonly store: AssistantStore;
  private readonly lookups: ChangeLookups;

  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly gateway: AiGateway,
    private readonly services: ToolRunnerServices,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.store = new AssistantStore(database);
    this.lookups = createChangeLookups(database);
  }

  // ---- reading and deleting history (none of it calls the provider) ----

  public async list(userId: string): ReturnType<AssistantStore["listConversations"]> {
    return this.store.listConversations(userId);
  }

  public async conversation(userId: string, id: string): Promise<AssistantConversationView> {
    const summary = await this.store.findConversation(userId, id);
    if (summary === undefined) throw this.missing();
    const stored = await this.store.messages(id);
    const actions = await this.store.actionsForMessages(
      userId,
      stored.filter((message) => message.role === "assistant").map((message) => message.id),
    );
    const now = this.now();
    return {
      ...summary,
      messages: stored.map((message) =>
        toMessageView(
          message,
          (actions.get(message.id) ?? []).map((row) => toActionView(row, now)),
        ),
      ),
    };
  }

  public async remove(userId: string, id: string): Promise<void> {
    if (!(await this.store.deleteConversation(userId, id))) throw this.missing();
  }

  // ---- sending a message ----

  /**
   * Everything that can be refused for a reason the person can fix, before a
   * stream is opened, so a bad request is an ordinary error response rather
   * than an error event inside a stream.
   */
  public async prepare(user: AssistantUser, request: AssistantSendRequest): Promise<PreparedTurn> {
    const text = requireText(request.text);
    const images = readImages(request.images);
    if (text.length === 0 && images.length === 0) {
      throw new ApplicationFailureException(
        validationFailed({ text: ["Type a message, or attach a photo, first."] }),
      );
    }
    if (request.conversationId === undefined) {
      return { user, conversationId: randomUUID(), isNew: true, text, images, history: [] };
    }
    const existing = await this.store.findConversation(user.id, request.conversationId);
    if (existing === undefined) throw this.missing();
    return {
      user,
      conversationId: existing.id,
      isNew: false,
      text,
      images,
      history: await this.store.messages(existing.id),
    };
  }

  /**
   * Runs one message. Never throws: whatever goes wrong is reported through
   * `emit` as an error event, because by now the response is a stream and a
   * status code can no longer carry it.
   */
  public async run(
    turn: PreparedTurn,
    emit: (event: AssistantStreamEvent) => void,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      await this.runTurn(turn, emit, signal);
    } catch (error: unknown) {
      emit(
        error instanceof ApplicationFailureException
          ? { type: "error", code: error.failure.code, message: error.failure.detail }
          : {
              type: "error",
              code: "assistant.failed",
              message:
                "Something went wrong and the assistant could not answer. Nothing was changed.",
            },
      );
    }
  }

  private async runTurn(
    turn: PreparedTurn,
    emit: (event: AssistantStreamEvent) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const { user } = turn;
    const assistantMessageId = randomUUID();
    const steps: AssistantStepView[] = [];
    const proposed: string[] = [];
    const texts: string[] = [];
    let failure: ApplicationFailureException | undefined;
    let cost = { estimatedCostUsd: 0, priced: true, calls: 0 };

    await this.gateway.press(user, "assistant_chat", async (press) => {
      try {
        await this.converse({
          turn,
          press,
          emit,
          signal,
          assistantMessageId,
          steps,
          proposed,
          texts,
        });
      } catch (error: unknown) {
        if (error instanceof AiError) {
          failure = aiFailureFor(error);
        } else {
          throw error;
        }
      }
      cost = press.cost();
    });

    // A refusal before anything was produced (no limit left, nothing
    // configured, a provider that said no) is not part of the conversation;
    // the person keeps what they typed and sees why. A stopped or failed answer
    // that had already said or looked up something is kept, so what they were
    // shown does not vanish from under them.
    if (failure !== undefined && texts.length === 0 && steps.length === 0) throw failure;

    if (failure !== undefined) {
      emit({ type: "error", code: failure.failure.code, message: failure.failure.detail });
      steps.push({
        id: "error",
        label: "Stopped",
        status: "failed",
        detail: failure.failure.detail,
      });
    }

    const body = texts.join("\n\n").trim();
    const stored = failure === undefined ? body : body.length > 0 ? body : failure.failure.detail;
    await this.store.insertTurn({
      conversationId: turn.conversationId,
      isNew: turn.isNew,
      userId: user.id,
      title: titleFrom(turn.text, turn.images.length > 0),
      user: { id: randomUUID(), body: turn.text, imageCount: turn.images.length },
      assistant: {
        id: assistantMessageId,
        body: stored,
        steps,
        costMicroUsd: Math.round(cost.estimatedCostUsd * 1_000_000),
        modelCalls: cost.calls,
        priced: cost.priced,
      },
    });

    const actions = await this.store.actionsForMessages(user.id, [assistantMessageId]);
    const now = this.now();
    const conversation = await this.store.findConversation(user.id, turn.conversationId);
    if (conversation !== undefined) emit({ type: "conversation", conversation });
    const stored2 = (await this.store.messages(turn.conversationId)).find(
      (message) => message.id === assistantMessageId,
    );
    if (stored2 !== undefined) {
      emit({
        type: "done",
        message: toMessageView(
          stored2,
          (actions.get(assistantMessageId) ?? []).map((row) => toActionView(row, now)),
        ),
      });
    }
  }

  private async converse(input: {
    readonly turn: PreparedTurn;
    readonly press: AiPress;
    readonly emit: (event: AssistantStreamEvent) => void;
    readonly signal: AbortSignal;
    readonly assistantMessageId: string;
    readonly steps: AssistantStepView[];
    readonly proposed: string[];
    readonly texts: string[];
  }): Promise<void> {
    const { turn, press, emit, signal, steps, proposed, texts } = input;
    const { user } = turn;
    const tools = toolsForRole(user.role).filter(
      (tool) => tool.name !== "suggest_photo_item" || turn.images.length > 0,
    );
    const messages: AiMessage[] = [
      { role: "system", content: systemPrompt(user, this.now()) },
      ...this.historyFor(turn.history),
      { role: "user", content: this.contentFor(turn.text, turn.images) },
    ];

    for (let call = 1; call <= MAX_MODEL_CALLS_PER_MESSAGE; call += 1) {
      const final = call === MAX_MODEL_CALLS_PER_MESSAGE;
      let partial = "";
      let response: Awaited<ReturnType<AiPress["call"]>>;
      try {
        response = await press.call({
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          messages,
          signal,
          ...(final ? {} : { tools: toModelTools(tools) }),
          onTextDelta: (delta) => {
            if (partial.length === 0 && texts.length > 0) {
              // A second stretch of text after tool use starts a new paragraph.
              emit({ type: "text", delta: "\n\n" });
            }
            partial += delta;
            emit({ type: "text", delta });
          },
        });
      } catch (error: unknown) {
        // Whatever of an answer had already been written is kept when the
        // call is stopped or fails part-way.
        if (partial.trim().length > 0) texts.push(partial.trim());
        throw error;
      }

      if (response.text !== null && response.text.trim().length > 0)
        texts.push(response.text.trim());

      if (response.toolCalls.length === 0) {
        if (response.text === null || response.text.trim().length === 0) {
          if (texts.length === 0) {
            texts.push(
              "I could not put an answer together for that. That attempt may still have been charged; try rephrasing it.",
            );
          }
        }
        return;
      }

      messages.push({
        role: "assistant",
        content: response.text,
        tool_calls: response.toolCalls,
      });
      for (const toolCall of response.toolCalls) {
        const output = await this.runToolCall({
          toolCall,
          hasPhotos: turn.images.length > 0,
          user,
          conversationId: turn.conversationId,
          assistantMessageId: input.assistantMessageId,
          steps,
          proposed,
          emit,
        });
        messages.push({ role: "tool", tool_call_id: toolCall.id, content: output });
      }
    }
  }

  private async runToolCall(input: {
    readonly toolCall: AiToolCall;
    readonly hasPhotos: boolean;
    readonly user: AssistantUser;
    readonly conversationId: string;
    readonly assistantMessageId: string;
    readonly steps: AssistantStepView[];
    readonly proposed: string[];
    readonly emit: (event: AssistantStreamEvent) => void;
  }): Promise<string> {
    const { toolCall, user, steps, emit } = input;
    const stepId = `s${String(steps.length + 1)}`;
    const report = (step: Omit<AssistantStepView, "id">): void => {
      const full: AssistantStepView = { id: stepId, ...step };
      const index = steps.findIndex((existing) => existing.id === stepId);
      if (index === -1) steps.push(full);
      else steps[index] = full;
      emit({ type: "step", step: full });
    };
    const tool = findAssistantTool(toolCall.function.name);

    /* Offered tools, not merely known ones: a tool held back because its
     * feature is off must also be refused when a model names it anyway. */
    if (
      tool === undefined ||
      !toolsForRole(user.role).includes(tool) ||
      (tool.name === "suggest_photo_item" && !input.hasPhotos)
    ) {
      report({ label: "A tool that is not available", status: "failed", detail: null });
      return JSON.stringify({ error: "That tool is not available." });
    }

    let args: Readonly<Record<string, unknown>> = {};
    try {
      const parsed: unknown = JSON.parse(
        toolCall.function.arguments === "" ? "{}" : toolCall.function.arguments,
      );
      if (isRecord(parsed)) args = parsed;
    } catch {
      report({ label: tool.label({}), status: "failed", detail: "The request was malformed." });
      return JSON.stringify({ error: "The arguments were not valid JSON. Try again." });
    }

    const label = tool.label(args);
    let validated: Readonly<Record<string, unknown>>;
    try {
      validated = tool.validate(args);
    } catch (error: unknown) {
      const reason =
        error instanceof ToolValidationError ? error.message : "Those arguments were not accepted.";
      report({ label, status: "failed", detail: reason });
      return JSON.stringify({ error: reason });
    }

    if (tool.kind === "read") {
      report({ label, status: "running", detail: null });
      try {
        const result = await tool.run(
          { services: this.services, actor: user, now: this.now() },
          validated,
        );
        const items = itemLinks(tool.name, result);
        const suggestedName = validated["name"];
        const suggestedPart = validated["partNumber"];
        report({
          label,
          status: "done",
          detail: summariseResult(result),
          ...(items.length === 0 ? {} : { items }),
          ...(tool.name !== "suggest_photo_item"
            ? {}
            : {
                photoSuggestion: {
                  ...(typeof suggestedName === "string" ? { name: suggestedName } : {}),
                  ...(typeof suggestedPart === "string" ? { partNumber: suggestedPart } : {}),
                },
              }),
        });
        return serialiseResult(result);
      } catch (error: unknown) {
        const reason =
          error instanceof ApplicationFailureException
            ? error.failure.detail
            : "That lookup failed.";
        report({ label, status: "failed", detail: reason });
        return JSON.stringify({ error: reason });
      }
    }

    // A write: propose it, freeze the arguments, and tell the model it is waiting.
    if (input.proposed.length >= MAX_PROPOSALS_PER_MESSAGE) {
      report({ label, status: "failed", detail: "Too many changes proposed at once." });
      return JSON.stringify({
        error: `At most ${String(MAX_PROPOSALS_PER_MESSAGE)} changes can be proposed in one reply. Ask the person to confirm these first.`,
      });
    }
    const { summary, details } = await tool.describe(validated, this.lookups);
    const stored: JsonObject = Object.fromEntries(
      Object.entries(validated).filter(
        ([key, value]) =>
          key !== "actionSummary" && key !== "idempotencyKey" && value !== undefined,
      ),
    ) as JsonObject;
    const id = await this.store.insertAction({
      userId: user.id,
      conversationId: input.conversationId,
      messageId: input.assistantMessageId,
      toolName: tool.name,
      arguments: stored,
      summary: [summary, ...details].join("\n"),
      expiresAt: new Date(this.now().getTime() + ACTION_LIFETIME_MS),
    });
    input.proposed.push(id);
    report({ label, status: "awaiting_confirmation", detail: null });
    const row = await this.store.findAction(user.id, id);
    if (row !== undefined) emit({ type: "action", action: toActionView(row, this.now()) });
    return JSON.stringify({
      status: "awaiting_user_confirmation",
      summary,
      note: "The person has been shown a confirmation card. Nothing has changed yet. Tell them it is waiting for them to confirm, in one short sentence.",
    });
  }

  // ---- confirming or cancelling a proposed change ----

  /**
   * Confirming is the only thing that runs a change, and it costs nothing: it
   * is a button on a card, not a message to the provider. The action row is
   * locked for the length of the change, so a double click runs it once and
   * the second click is told what the first did.
   */
  public async decide(
    user: AssistantUser,
    actionId: string,
    decision: "confirm" | "cancel",
  ): Promise<AssistantActionView> {
    const row = await this.store.findAction(user.id, actionId);
    if (row === undefined) throw this.missing();
    const now = this.now();

    if (row.status !== "Pending") return toActionView(row, now);

    if (row.expiresAt.getTime() <= now.getTime()) {
      await this.store.decideAction(
        row.id,
        "Expired",
        "This was not confirmed in time, so nothing was changed. Ask again if you still want it.",
        {},
        this.database,
        now,
      );
      return this.view(user.id, row.id);
    }

    if (decision === "cancel") {
      await this.store.decideAction(
        row.id,
        "Cancelled",
        "You cancelled this, so nothing was changed.",
        {},
        this.database,
        now,
      );
      return this.view(user.id, row.id);
    }

    const tool = findAssistantTool(row.toolName);
    if (tool === undefined || !toolsForRole(user.role).includes(tool)) {
      await this.store.decideAction(
        row.id,
        "Failed",
        "Your role can no longer make this change, so nothing was changed.",
        { failureCode: "assistant.permission_denied" },
        this.database,
        now,
      );
      return this.view(user.id, row.id);
    }

    try {
      await this.database.transaction().execute(async (tx) => {
        const locked = await this.store.findAction(user.id, row.id, tx, true);
        if (locked?.status !== "Pending") return;
        const result = await runWriteToolInTransaction(
          this.services,
          tx,
          row.toolName,
          row.arguments,
          user,
        );
        await this.store.decideAction(
          row.id,
          "Confirmed",
          outcomeOf(result),
          { resultIds: idsOf(result) },
          tx,
          now,
        );
      });
    } catch (error: unknown) {
      const reason =
        error instanceof ApplicationFailureException
          ? error.failure.detail
          : "Something went wrong, so nothing was changed.";
      await this.store.decideAction(
        row.id,
        "Failed",
        `That did not go through: ${reason}`,
        {
          failureCode:
            error instanceof ApplicationFailureException
              ? error.failure.code.slice(0, 80)
              : "assistant.change_failed",
        },
        this.database,
        now,
      );
    }
    return this.view(user.id, row.id);
  }

  // ---- helpers ----

  private async view(userId: string, id: string): Promise<AssistantActionView> {
    const row = await this.store.findAction(userId, id);
    if (row === undefined) throw this.missing();
    return toActionView(row, this.now());
  }

  private missing(): ApplicationFailureException {
    return new ApplicationFailureException(
      resourceUnavailable({ detail: "That conversation could not be found." }),
    );
  }

  private contentFor(
    text: string,
    images: readonly AiImageInput[],
  ): string | readonly AiContentPart[] {
    if (images.length === 0) return text;
    return [
      { type: "text", text: text.length > 0 ? text : "Here is a photo." },
      ...images.map((image): AiContentPart => ({
        type: "image_url",
        image_url: { url: `data:${image.mediaType};base64,${image.base64}`, detail: "auto" },
      })),
    ];
  }

  /**
   * Earlier turns go back as plain text only: what was asked, what was
   * answered, and what became of each proposed change. Old tool results are
   * not replayed (they would be stale, and are most of the cost); the model
   * looks again if it needs a figure. Photographs are not kept, so a note says
   * they existed.
   */
  private historyFor(history: readonly StoredMessage[]): readonly AiMessage[] {
    const usable = history.filter(
      (message) => !message.steps.some((step) => step.id === "error") || message.body.length > 0,
    );
    const picked: AiMessage[] = [];
    let used = 0;
    for (const message of [...usable].reverse().slice(0, HISTORY_MESSAGES)) {
      const note =
        message.role === "user" && message.imageCount > 0
          ? `\n[${String(message.imageCount)} photo${message.imageCount === 1 ? "" : "s"} attached, no longer available]`
          : "";
      const text = `${message.body}${note}`.slice(0, 4_000);
      used += text.length;
      if (used > HISTORY_CHARACTERS && picked.length > 0) break;
      picked.unshift({ role: message.role, content: text });
    }
    return picked;
  }
}

const summariseResult = (result: unknown): string => {
  if (isRecord(result)) {
    for (const key of [
      "rows",
      "items",
      "jobs",
      "locations",
      "reservations",
      "users",
      "suggestions",
      "deliveries",
      "largestStockHoldings",
    ]) {
      const list = result[key];
      if (Array.isArray(list)) return `${String(list.length)} found`;
    }
  }
  return "Done";
};

const ID_KEYS = [
  "transactionId",
  "itemId",
  "jobId",
  "reservationId",
  "requestId",
  "locationId",
  "userId",
] as const;

const idsOf = (result: unknown): JsonObject => {
  if (!isRecord(result)) return {};
  const ids: Record<string, string> = {};
  for (const key of ID_KEYS) {
    const value = result[key];
    if (typeof value === "string") ids[key] = value;
  }
  return ids;
};

const outcomeOf = (result: unknown): string => {
  if (isRecord(result) && Array.isArray(result["sessionIds"])) {
    return "Suggestions saved. Open Intake to check them and confirm the receipts.";
  }
  if (isRecord(result) && isRecord(result["item"])) {
    const item = result["item"];
    const name = typeof item["name"] === "string" ? item["name"] : undefined;
    const onHand = typeof item["onHand"] === "string" ? item["onHand"] : undefined;
    const unit = typeof item["unit"] === "string" ? item["unit"] : "";
    if (name !== undefined && onHand !== undefined) {
      return `Done. ${sanitise(name, 120)} now totals ${String(Number(onHand))} ${sanitise(unit, 20)} across all locations.`.replace(
        /\s+/gu,
        " ",
      );
    }
  }
  return "Done.";
};

export type { AssistantMessageView, UserRole };

function itemLinks(tool: string, result: unknown): NonNullable<AssistantStepView["items"]> {
  if (!isRecord(result)) return [];
  const rows: unknown[] =
    tool === "get_item" || tool === "lookup_item"
      ? [result["item"]]
      : tool === "search_items" && Array.isArray(result["rows"])
        ? (result["rows"].slice(0, 5) as unknown[])
        : [];
  return rows.flatMap((row) => {
    if (!isRecord(row)) return [];
    const { id, reference, name, unit, onHand } = row;
    if (
      typeof id !== "string" ||
      typeof reference !== "string" ||
      typeof name !== "string" ||
      typeof unit !== "string" ||
      typeof onHand !== "string"
    )
      return [];
    return [{ id, reference, name, unit, onHand }];
  });
}

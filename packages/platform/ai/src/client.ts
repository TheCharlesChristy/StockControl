import type { AiConfiguration } from "./configuration";
import type { AiUsageLedger } from "./ledger";
import { lookupRates, priceUsage, type AiUsage, type PricedUsage } from "./pricing";

/*
 * The one place the application talks to the AI provider. Three rules live
 * here because they are about money and must not depend on every feature
 * remembering them:
 *
 * 1. A call is made only when a caller hands in the person who asked for it.
 *    There is no constructor, timer or queue handler in this file that issues
 *    a request on its own, and no retry: a failed call is reported and the
 *    person presses the button again if they want to pay for another try.
 * 2. Every attempt that reached the provider writes a usage row, including the
 *    ones that failed, because a call can be billed even when its answer is
 *    unusable.
 * 3. The monthly cap, when one is set, is checked before the request leaves.
 *    A single call can overshoot it by what that call costs; that is the price
 *    of not holding a lock across a network round trip.
 *
 * The wire format is OpenAI's Responses API (`POST {base}/responses`), not
 * Chat Completions. Chat Completions refuses function tools on OpenAI's
 * reasoning models unless `reasoning_effort` is "none" (400 invalid_request_error,
 * param reasoning_effort), and OpenAI recommends Responses for new work. The
 * callers keep a chat-shaped `AiMessage` list; it is translated here, in one
 * place, so no feature has to know which endpoint is behind it.
 */

export type AiErrorCode =
  | "ai.not_configured"
  | "ai.budget_exhausted"
  | "ai.provider_rejected"
  | "ai.rate_limited"
  | "ai.timed_out"
  | "ai.unreachable"
  | "ai.invalid_response"
  | "ai.cancelled"
  | "ai.ledger_unavailable";

/**
 * Carries a code and, for a refusal, the provider's HTTP status — never the
 * provider's own message, which can echo the request, nor an upstream error's
 * message, which can carry a URL with credentials in it.
 */
export class AiError extends Error {
  public readonly code: AiErrorCode;
  public readonly status: number | undefined;
  /**
   * The provider's short error identifiers (`model_not_found`, `max_tokens`),
   * kept only when they look like identifiers. Never its message, which can
   * quote the request back.
   */
  public readonly providerReason: string | undefined;

  public constructor(code: AiErrorCode, message: string, status?: number, providerReason?: string) {
    super(message);
    this.name = "AiError";
    this.code = code;
    this.status = status;
    this.providerReason = providerReason;
  }
}

export type AiContentPart =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "image_url";
      readonly image_url: { readonly url: string; readonly detail?: "low" | "high" | "auto" };
    }
  /**
   * A document sent as base64 bytes. Only PDF is used today; the provider
   * reads its text and renders its pages, so it costs more than the same
   * words typed.
   */
  | {
      readonly type: "file";
      readonly file: {
        readonly filename: string;
        readonly mediaType: "application/pdf";
        readonly base64: string;
      };
    };

export type AiMessage =
  | { readonly role: "system" | "user"; readonly content: string | readonly AiContentPart[] }
  | {
      readonly role: "assistant";
      readonly content: string | null;
      readonly tool_calls?: readonly AiToolCall[];
    }
  | { readonly role: "tool"; readonly tool_call_id: string; readonly content: string };

export interface AiToolCall {
  readonly id: string;
  readonly type: "function";
  readonly function: { readonly name: string; readonly arguments: string };
}

export interface AiToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

export interface AiRequest {
  /** A snake_case id, recorded against the spend. */
  readonly feature: string;
  /** The person who pressed the button. */
  readonly actorUserId: string;
  readonly messages: readonly AiMessage[];
  readonly maxOutputTokens: number;
  /** A JSON schema the answer must match. */
  readonly responseSchema?: {
    readonly name: string;
    readonly schema: Readonly<Record<string, unknown>>;
  };
  readonly tools?: readonly AiToolDefinition[];
  /**
   * Asks the provider to stream, and hands each piece of visible answer text
   * to this callback as it arrives. The returned `AiResponse` is still built
   * from the provider's final response object, never from the pieces, so a
   * dropped or reordered chunk can change what the person watched but not what
   * is recorded or billed.
   */
  readonly onTextDelta?: (delta: string) => void;
  /** Lets the person stop a streamed answer; the call is then recorded as failed. */
  readonly signal?: AbortSignal;
}

export interface AiResponse {
  readonly text: string | null;
  readonly toolCalls: readonly AiToolCall[];
  readonly finishReason: string | null;
  readonly usage: AiUsage;
  readonly estimatedCostMicroUsd: number;
  /** False when no rate was known, so the cost above is 0 because it is unknown. */
  readonly priced: boolean;
}

export interface AiLogger {
  log(entry: Readonly<Record<string, unknown>>): void;
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const IDENTIFIER = /^[A-Za-z0-9_.-]{1,64}$/u;

/**
 * Without this a refusal reads "the provider refused the request" and nobody
 * can tell a wrong model name from an unsupported setting. The provider's
 * `code`, `type` and `param` are short identifiers; its `message` is skipped.
 */
const readProviderReason = async (response: Response): Promise<string | undefined> => {
  try {
    const body: unknown = JSON.parse((await response.text()).slice(0, 16_384));
    const error = isRecord(body) && isRecord(body.error) ? body.error : undefined;
    if (error === undefined) return undefined;
    const parts: string[] = [];
    for (const key of ["code", "type", "param"] as const) {
      const value = error[key];
      if (typeof value === "string" && IDENTIFIER.test(value) && !parts.includes(value)) {
        parts.push(key === "param" ? `param ${value}` : value);
      }
    }
    return parts.length === 0 ? undefined : parts.join(", ");
  } catch {
    return undefined;
  }
};

const nonNegativeInteger = (value: unknown): number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;

const readUsage = (body: unknown): AiUsage => {
  const usage = isRecord(body) && isRecord(body.usage) ? body.usage : {};
  const details = isRecord(usage.input_tokens_details) ? usage.input_tokens_details : {};
  const inputTokens = nonNegativeInteger(usage.input_tokens);
  return {
    inputTokens,
    cachedInputTokens: Math.min(nonNegativeInteger(details.cached_tokens), inputTokens),
    // Reasoning tokens are inside output_tokens, and are billed as output.
    outputTokens: nonNegativeInteger(usage.output_tokens),
  };
};

interface ParsedOutput {
  readonly text: string | null;
  readonly toolCalls: readonly AiToolCall[];
}

/**
 * `output` is a list of items of different kinds, in the order the model
 * produced them, so it is walked by `type` rather than indexed: a reasoning
 * model puts a `reasoning` item first, and the answer is not `output[0]`.
 */
const readOutput = (body: Record<string, unknown>): ParsedOutput | undefined => {
  if (!Array.isArray(body.output)) return undefined;
  const texts: string[] = [];
  const calls: AiToolCall[] = [];
  for (const item of body.output as unknown[]) {
    if (!isRecord(item)) continue;
    if (item.type === "message" && Array.isArray(item.content)) {
      for (const part of item.content as unknown[]) {
        if (isRecord(part) && part.type === "output_text" && typeof part.text === "string") {
          texts.push(part.text);
        }
      }
    } else if (item.type === "function_call") {
      const { call_id: callId, name, arguments: args } = item;
      if (typeof callId !== "string" || typeof name !== "string" || typeof args !== "string") {
        continue;
      }
      calls.push({ id: callId, type: "function", function: { name, arguments: args } });
    }
  }
  return { text: texts.length === 0 ? null : texts.join(""), toolCalls: calls };
};

/**
 * `completed` is a normal end. `incomplete` carries its reason, and running
 * out of output tokens is by far the likeliest: reasoning tokens count against
 * the cap, so a small cap can be spent before any answer appears.
 */
const readFinishReason = (body: Record<string, unknown>): string | null => {
  if (body.status === "incomplete") {
    const details = isRecord(body.incomplete_details) ? body.incomplete_details : {};
    return typeof details.reason === "string" && IDENTIFIER.test(details.reason)
      ? details.reason
      : "incomplete";
  }
  return typeof body.status === "string" ? body.status : null;
};

const toInputContent = (content: string | readonly AiContentPart[]): unknown =>
  typeof content === "string"
    ? content
    : content.map((part) =>
        part.type === "text"
          ? { type: "input_text", text: part.text }
          : part.type === "file"
            ? {
                type: "input_file",
                filename: part.file.filename,
                file_data: `data:${part.file.mediaType};base64,${part.file.base64}`,
              }
            : {
                type: "input_image",
                image_url: part.image_url.url,
                detail: part.image_url.detail ?? "auto",
              },
      );

/**
 * A replayed assistant turn is sent without the provider's own item ids. With
 * an id, the provider insists the reasoning item that preceded it comes too,
 * and with storage off (see `store` below) there is nothing to refer to.
 */
const toInputItems = (messages: readonly AiMessage[]): readonly unknown[] =>
  messages.flatMap((message): unknown[] => {
    if (message.role === "tool") {
      return [
        { type: "function_call_output", call_id: message.tool_call_id, output: message.content },
      ];
    }
    if (message.role === "assistant") {
      return [
        ...(message.content === null || message.content.length === 0
          ? []
          : [{ role: "assistant", content: message.content }]),
        ...(message.tool_calls ?? []).map((call) => ({
          type: "function_call",
          call_id: call.id,
          name: call.function.name,
          arguments: call.function.arguments,
        })),
      ];
    }
    return [{ role: message.role, content: toInputContent(message.content) }];
  });

interface StreamResult {
  /** The provider's own final `response` object, from its terminal event. */
  readonly final: unknown;
  /** The short identifier of an `error` event, when the stream ended in one. */
  readonly errorCode: string | undefined;
  readonly errored: boolean;
}

const TERMINAL_EVENTS = new Set(["response.completed", "response.incomplete", "response.failed"]);

/**
 * Reads a Responses API server-sent-event stream. Only two things are taken
 * from it: the text deltas, which exist to be shown while the answer is still
 * being written, and the `response` object carried by the terminal event,
 * which is the same object a non-streaming call returns and so goes through
 * the same parsing. Everything between (item added, part done, argument
 * deltas) is deliberately ignored: that is what makes this tolerant of events
 * the provider adds later.
 */
const readEventStream = async (
  response: Response,
  onTextDelta: (delta: string) => void,
): Promise<StreamResult> => {
  const reader: ReadableStreamDefaultReader<Uint8Array> | undefined = response.body?.getReader();
  if (reader === undefined) return { final: undefined, errorCode: undefined, errored: false };
  const decoder = new TextDecoder();
  let buffer = "";
  let final: unknown;
  let errorCode: string | undefined;
  let errored = false;

  const handle = (block: string): void => {
    const data = block
      .split(/\r?\n/u)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /u, ""))
      .join("\n");
    if (data.length === 0 || data === "[DONE]") return;
    let event: unknown;
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    if (!isRecord(event) || typeof event.type !== "string") return;
    if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
      onTextDelta(event.delta);
    } else if (TERMINAL_EVENTS.has(event.type) && isRecord(event.response)) {
      final = event.response;
    } else if (event.type === "error") {
      errored = true;
      const code = event.code;
      errorCode = typeof code === "string" && IDENTIFIER.test(code) ? code : undefined;
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (value !== undefined) buffer += decoder.decode(value, { stream: !done });
    const blocks = buffer.split(/\r?\n\r?\n/u);
    buffer = blocks.pop() ?? "";
    blocks.forEach(handle);
    if (done) break;
  }
  if (buffer.trim().length > 0) handle(buffer);
  return { final, errorCode, errored };
};

/*
 * What a call that was cut off after the provider accepted it probably cost.
 * Recording zero for these let the monthly cap undercount: a stopped or
 * timed-out call is still billed for its input, and ten presses a minute of
 * them added nothing to the total the cap reads. Only the input is estimated,
 * because how much of the answer was produced is unknowable; a photograph is
 * counted at a flat figure above what a high-detail image costs, so the
 * estimate errs towards spending more, the safe direction for a cap.
 */
const TOKENS_PER_IMAGE = 1_600;
/*
 * A PDF is text plus a picture of every page, and its page count is not known
 * without opening it, so an interrupted call is estimated as a few pages. It
 * errs towards counting the spend rather than missing it.
 */
const TOKENS_PER_FILE = 5_000;
const CHARACTERS_PER_TOKEN = 4;

const estimateInterruptedUsage = (request: AiRequest): AiUsage => {
  let characters = 0;
  let images = 0;
  let files = 0;
  for (const message of request.messages) {
    if (typeof message.content === "string") {
      characters += message.content.length;
    } else if (message.content !== null) {
      for (const part of message.content) {
        if (part.type === "text") characters += part.text.length;
        else if (part.type === "file") files += 1;
        else images += 1;
      }
    }
    if (message.role === "assistant" && message.tool_calls !== undefined) {
      characters += JSON.stringify(message.tool_calls).length;
    }
  }
  if (request.tools !== undefined) characters += JSON.stringify(request.tools).length;
  return {
    inputTokens:
      Math.ceil(characters / CHARACTERS_PER_TOKEN) +
      images * TOKENS_PER_IMAGE +
      files * TOKENS_PER_FILE,
    cachedInputTokens: 0,
    outputTokens: 0,
  };
};

export class AiClient {
  public readonly providerHost: string;

  public constructor(
    private readonly configuration: AiConfiguration,
    private readonly ledger: AiUsageLedger,
    private readonly logger: AiLogger,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.providerHost = new URL(configuration.baseUrl).host;
  }

  public get model(): string {
    return this.configuration.model;
  }

  /** The monthly cap and what has been spent against it, for the buttons to show. */
  public async budget(): Promise<{
    readonly capMicroUsd: number | undefined;
    readonly spentMicroUsd: number;
  }> {
    return {
      capMicroUsd: this.configuration.monthlyBudgetMicroUsd,
      spentMicroUsd: await this.spentThisMonth(),
    };
  }

  public async complete(request: AiRequest): Promise<AiResponse> {
    await this.refuseWhenOverBudget();

    const started = this.now().getTime();
    const record = async (
      outcome: "succeeded" | "failed",
      usage: AiUsage,
      requestId: string | null,
    ): Promise<PricedUsage> => {
      const priced = priceUsage(this.configuration.model, usage, this.configuration.rateOverride);
      try {
        await this.ledger.record({
          feature: request.feature,
          model: this.configuration.model,
          providerHost: this.providerHost,
          inputTokens: usage.inputTokens,
          cachedInputTokens: usage.cachedInputTokens,
          outputTokens: usage.outputTokens,
          estimatedCostMicroUsd: priced.microUsd,
          pricingBasis: priced.basis,
          outcome,
          latencyMs: Math.max(0, this.now().getTime() - started),
          requestId,
          actorUserId: request.actorUserId,
        });
      } catch (error: unknown) {
        // The answer is already paid for, so losing it because the ledger
        // write failed would charge twice. Say so loudly instead.
        this.logger.log({
          event: "ai.usage_not_recorded",
          feature: request.feature,
          errorName: error instanceof Error ? error.name : "unknown",
        });
      }
      return priced;
    };

    const none: AiUsage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, this.configuration.timeoutMilliseconds);
    const signal =
      request.signal === undefined
        ? controller.signal
        : AbortSignal.any([controller.signal, request.signal]);
    const cancelled = (): boolean => request.signal?.aborted === true && !controller.signal.aborted;

    const stoppedBeforeSending = request.signal?.aborted === true;
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.configuration.baseUrl}/responses`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.configuration.apiKey}`,
        },
        body: JSON.stringify(this.buildBody(request)),
        signal,
      });
    } catch {
      clearTimeout(timer);
      /*
       * A non-streaming call, which is every photograph read, gets no answer
       * and no headers until the model has finished, so a timeout here is the
       * usual way a billed call ends. Recording it as free let the monthly cap
       * undercount. A stop or a deadline is estimated like one that fails
       * mid-answer; "could not be reached" and "stopped before it was sent" are
       * not, because nothing reached the provider to bill.
       */
      const mayHaveBeenBilled = !stoppedBeforeSending && (cancelled() || controller.signal.aborted);
      await record("failed", mayHaveBeenBilled ? estimateInterruptedUsage(request) : none, null);
      if (cancelled()) {
        throw new AiError("ai.cancelled", "The request was stopped before the provider answered.");
      }
      if (controller.signal.aborted) {
        throw new AiError("ai.timed_out", "The AI provider took too long to answer.");
      }
      throw new AiError("ai.unreachable", "The AI provider could not be reached.");
    }

    try {
      const requestId = response.headers.get("x-request-id");
      if (!response.ok) {
        await record("failed", none, requestId);
        const providerReason = await readProviderReason(response);
        this.logger.log({
          event: "ai.provider_refused",
          feature: request.feature,
          status: response.status,
          ...(providerReason === undefined ? {} : { providerReason }),
        });
        throw new AiError(
          response.status === 429 ? "ai.rate_limited" : "ai.provider_rejected",
          `The AI provider refused the request (status ${String(response.status)}).`,
          response.status,
          providerReason,
        );
      }

      let body: unknown;
      try {
        if (request.onTextDelta === undefined) {
          body = await response.json();
        } else {
          const streamed = await readEventStream(response, request.onTextDelta);
          if (streamed.errored || streamed.final === undefined) {
            // A stream that ends in an error event, or without a terminal
            // event, may still have been billed for what it produced, but no
            // usage figure was delivered to record.
            await record("failed", estimateInterruptedUsage(request), requestId);
            if (streamed.errored) {
              throw new AiError(
                "ai.provider_rejected",
                "The AI provider could not produce an answer.",
                undefined,
                streamed.errorCode,
              );
            }
            throw new AiError("ai.invalid_response", "The AI provider's answer ended early.");
          }
          body = streamed.final;
        }
      } catch (error: unknown) {
        if (error instanceof AiError) throw error;
        // Aborting mid-body surfaces here, not at the fetch above. The provider
        // has the whole prompt by now, so it is billed even though no usage
        // figure arrived.
        await record("failed", estimateInterruptedUsage(request), requestId);
        if (cancelled()) {
          throw new AiError("ai.cancelled", "The request was stopped before the answer finished.");
        }
        throw controller.signal.aborted
          ? new AiError("ai.timed_out", "The AI provider took too long to answer.")
          : new AiError(
              "ai.invalid_response",
              "The AI provider's answer could not be read.",
              undefined,
            );
      }

      const usage = readUsage(body);
      const output = isRecord(body) ? readOutput(body) : undefined;
      if (!isRecord(body) || output === undefined) {
        await record("failed", usage, requestId);
        throw new AiError(
          "ai.invalid_response",
          "The AI provider's answer was not in the expected shape.",
        );
      }

      if (body.status === "failed") {
        await record("failed", usage, requestId);
        const error = isRecord(body.error) ? body.error : {};
        const code =
          typeof error.code === "string" && IDENTIFIER.test(error.code) ? error.code : undefined;
        this.logger.log({
          event: "ai.provider_failed",
          feature: request.feature,
          ...(code === undefined ? {} : { providerReason: code }),
        });
        throw new AiError(
          "ai.provider_rejected",
          "The AI provider could not produce an answer.",
          undefined,
          code,
        );
      }

      const priced = await record("succeeded", usage, requestId);
      return {
        text: output.text,
        toolCalls: output.toolCalls,
        finishReason: readFinishReason(body),
        usage,
        estimatedCostMicroUsd: priced.microUsd,
        priced: priced.basis !== null,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private buildBody(request: AiRequest): Record<string, unknown> {
    return {
      model: this.configuration.model,
      input: toInputItems(request.messages),
      // The Responses API refuses fewer than 16, and the cap includes
      // reasoning tokens, not only the visible answer.
      max_output_tokens: Math.max(16, request.maxOutputTokens),
      // Nothing is kept on the provider's side: every turn replays what it
      // needs, and a stockroom's catalogue and photographs have no reason to
      // sit in a provider's response store.
      store: false,
      ...(request.onTextDelta === undefined ? {} : { stream: true }),
      ...(this.configuration.reasoningEffort === undefined
        ? {}
        : { reasoning: { effort: this.configuration.reasoningEffort } }),
      ...(request.responseSchema === undefined
        ? {}
        : {
            text: {
              format: {
                type: "json_schema",
                name: request.responseSchema.name,
                strict: true,
                schema: request.responseSchema.schema,
              },
            },
          }),
      ...(request.tools === undefined || request.tools.length === 0
        ? {}
        : {
            // Not strict: strict mode demands every property be required, and
            // the tools here take optional ones.
            tools: request.tools.map((tool) => ({
              type: "function",
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
              strict: false,
            })),
          }),
    };
  }

  private async refuseWhenOverBudget(): Promise<void> {
    const cap = this.configuration.monthlyBudgetMicroUsd;
    if (cap === undefined) return;
    /*
     * An unknown model prices every call at zero, so the running total never
     * moves and a cap that looks switched on would never stop anything.
     * Refusing here, before any money is spent, makes the gap visible the
     * first time somebody presses the button rather than at the next invoice.
     */
    if (
      this.configuration.rateOverride === undefined &&
      lookupRates(this.configuration.model) === undefined
    ) {
      throw new AiError(
        "ai.budget_exhausted",
        "The monthly AI spending limit cannot be checked because this model has no known price, so the request was not sent.",
      );
    }
    let spent: number;
    try {
      spent = await this.spentThisMonth();
    } catch {
      throw new AiError(
        "ai.ledger_unavailable",
        "AI spend could not be checked against the monthly limit, so the request was not sent.",
      );
    }
    if (spent >= cap) {
      throw new AiError("ai.budget_exhausted", "The monthly AI spending limit has been reached.");
    }
  }

  private spentThisMonth(): Promise<number> {
    return this.ledger.monthToDateMicroUsd(this.now());
  }
}

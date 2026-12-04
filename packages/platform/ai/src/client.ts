import type { AiConfiguration } from "./configuration";
import type { AiUsageLedger } from "./ledger";
import { priceUsage, type AiUsage, type PricedUsage } from "./pricing";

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
 */

export type AiErrorCode =
  | "ai.not_configured"
  | "ai.budget_exhausted"
  | "ai.provider_rejected"
  | "ai.rate_limited"
  | "ai.timed_out"
  | "ai.unreachable"
  | "ai.invalid_response"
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
  const details = isRecord(usage.prompt_tokens_details) ? usage.prompt_tokens_details : {};
  const inputTokens = nonNegativeInteger(usage.prompt_tokens);
  return {
    inputTokens,
    cachedInputTokens: Math.min(nonNegativeInteger(details.cached_tokens), inputTokens),
    outputTokens: nonNegativeInteger(usage.completion_tokens),
  };
};

const readToolCalls = (message: Record<string, unknown>): readonly AiToolCall[] => {
  if (!Array.isArray(message.tool_calls)) return [];
  const calls: AiToolCall[] = [];
  for (const entry of message.tool_calls as unknown[]) {
    if (!isRecord(entry) || typeof entry.id !== "string" || !isRecord(entry.function)) continue;
    const { name, arguments: args } = entry.function;
    if (typeof name !== "string" || typeof args !== "string") continue;
    calls.push({ id: entry.id, type: "function", function: { name, arguments: args } });
  }
  return calls;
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

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.configuration.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.configuration.apiKey}`,
        },
        body: JSON.stringify(this.buildBody(request)),
        signal: controller.signal,
      });
    } catch {
      clearTimeout(timer);
      await record("failed", none, null);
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
        body = await response.json();
      } catch {
        // Aborting mid-body surfaces here, not at the fetch above.
        await record("failed", none, requestId);
        throw controller.signal.aborted
          ? new AiError("ai.timed_out", "The AI provider took too long to answer.")
          : new AiError(
              "ai.invalid_response",
              "The AI provider's answer could not be read.",
              undefined,
            );
      }

      const usage = readUsage(body);
      const choice =
        isRecord(body) && Array.isArray(body.choices) ? (body.choices as unknown[])[0] : undefined;
      const message = isRecord(choice) && isRecord(choice.message) ? choice.message : undefined;
      if (message === undefined) {
        await record("failed", usage, requestId);
        throw new AiError(
          "ai.invalid_response",
          "The AI provider's answer was not in the expected shape.",
        );
      }

      const priced = await record("succeeded", usage, requestId);
      return {
        text: typeof message.content === "string" ? message.content : null,
        toolCalls: readToolCalls(message),
        finishReason:
          isRecord(choice) && typeof choice.finish_reason === "string"
            ? choice.finish_reason
            : null,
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
      messages: request.messages,
      // `max_completion_tokens` is what current OpenAI models accept; the older
      // `max_tokens` is rejected by its reasoning models. Compatible servers
      // that only know the old name need a proxy that maps it.
      max_completion_tokens: request.maxOutputTokens,
      ...(request.responseSchema === undefined
        ? {}
        : {
            response_format: {
              type: "json_schema",
              json_schema: {
                name: request.responseSchema.name,
                strict: true,
                schema: request.responseSchema.schema,
              },
            },
          }),
      ...(request.tools === undefined || request.tools.length === 0
        ? {}
        : {
            tools: request.tools.map((tool) => ({
              type: "function",
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
              },
            })),
          }),
    };
  }

  private async refuseWhenOverBudget(): Promise<void> {
    const cap = this.configuration.monthlyBudgetMicroUsd;
    if (cap === undefined) return;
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

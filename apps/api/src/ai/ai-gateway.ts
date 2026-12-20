import {
  serviceUnavailable,
  type AiCostView,
  type AiFeature,
  type AiStatusResponse,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import { AiError, type AiClient, type AiRequest, type AiResponse } from "@stockcontrol/platform-ai";

import {
  DAY_MILLISECONDS,
  DEFAULT_AI_PERSON_LIMITS,
  HOUR_MILLISECONDS,
  personLimitFailure,
  type PersonLimit,
} from "./person-limits";

/*
 * Every AI call in the API goes through here, which is what lets the rules
 * about money live in one place:
 *
 * - A press is one person asking for one thing. The gateway allows a person one
 *   press at a time, so a double click or a retrying browser cannot pay twice,
 *   and a handful per minute, so a front-end bug that fires a request in a loop
 *   is stopped after a few rather than running up the bill until somebody
 *   notices.
 * - Nothing here is reachable except from a route handler that has already
 *   checked the caller's capability; there is no timer, queue or startup path.
 */

const MAX_PRESSES_PER_MINUTE = 10;
const WINDOW_MILLISECONDS = 60_000;

export interface AiActor {
  readonly id: string;
}

/** What a feature uses to talk to the provider during one press. */
export interface AiPress {
  call(
    request: Pick<
      AiRequest,
      "messages" | "maxOutputTokens" | "responseSchema" | "tools" | "onTextDelta" | "signal"
    >,
  ): Promise<AiResponse>;
  cost(): AiCostView;
}

const unavailable = (code: string, detail: string): ApplicationFailureException =>
  new ApplicationFailureException(serviceUnavailable({ code, detail }));

/*
 * The status and the provider's own short error identifiers are in the text
 * on purpose: this sentence is the only place a stockroom, an administrator
 * and the API log all see, and "refused the request" alone cannot tell a wrong
 * model name from a setting the model does not support.
 */
const refusalDetail = (error: AiError): string => {
  const status = error.status;
  const what =
    status === undefined
      ? "The AI provider refused the request"
      : `The AI provider refused the request (error ${String(status)}${
          error.providerReason === undefined ? "" : `: ${error.providerReason}`
        })`;
  if (status === 401 || status === 403 || status === 404) {
    return `${what}. An administrator should check the API key and model name.`;
  }
  if (status !== undefined && status >= 400 && status < 500) {
    return `${what}. An administrator should check that the model name suits chat with tools; sending again will not help.`;
  }
  return `${what}. Send your message again to try once more.`;
};

export const aiFailureFor = (error: AiError): ApplicationFailureException => {
  switch (error.code) {
    case "ai.budget_exhausted":
      return unavailable(
        "ai.budget_exhausted",
        "This month's AI spending limit has been reached. An administrator can raise it, or it resets next month.",
      );
    case "ai.rate_limited":
      return unavailable(
        "ai.provider_busy",
        "The AI provider is busy. Wait a moment, then send your message again.",
      );
    case "ai.timed_out":
    case "ai.unreachable":
      return unavailable(
        "ai.provider_unreachable",
        "The AI provider did not answer. Nothing has changed; send your message again to try once more.",
      );
    case "ai.cancelled":
      return unavailable(
        "ai.cancelled",
        "You stopped that answer. Anything the assistant had already looked up is unchanged, and nothing was changed.",
      );
    case "ai.invalid_response":
      return unavailable(
        "ai.unusable_answer",
        "The AI gave an answer that could not be used. That attempt may still have been charged; send your message again to try once more.",
      );
    case "ai.ledger_unavailable":
      return unavailable(
        "ai.limit_check_failed",
        "AI use could not be checked against the monthly limit, so nothing was sent. Try again shortly.",
      );
    default:
      return unavailable("ai.provider_refused", refusalDetail(error));
  }
};

export class AiGateway {
  private readonly inFlight = new Set<string>();
  private readonly presses = new Map<string, number[]>();

  public constructor(
    private readonly client: AiClient | undefined,
    private readonly now: () => number = () => Date.now(),
    private readonly limit: PersonLimit = DEFAULT_AI_PERSON_LIMITS.assistant,
  ) {}

  public async status(): Promise<AiStatusResponse> {
    if (this.client === undefined) {
      return {
        enabled: false,
        model: null,
        providerHost: null,
        monthSpendUsd: 0,
        monthlyLimitUsd: null,
        limitReached: false,
      };
    }
    const budget = await this.client.budget();
    return {
      enabled: true,
      model: this.client.model,
      providerHost: this.client.providerHost,
      monthSpendUsd: budget.spentMicroUsd / 1_000_000,
      monthlyLimitUsd: budget.capMicroUsd === undefined ? null : budget.capMicroUsd / 1_000_000,
      limitReached: budget.capMicroUsd !== undefined && budget.spentMicroUsd >= budget.capMicroUsd,
    };
  }

  /** Runs one person's press of Send. Provider failures leave as plain-English failures. */
  public async press<T>(
    actor: AiActor,
    feature: AiFeature,
    work: (press: AiPress) => Promise<T>,
  ): Promise<T> {
    const client = this.client;
    if (client === undefined) {
      throw unavailable(
        "ai.not_configured",
        "AI has not been set up. An administrator needs to add an AI provider before the assistant can be used.",
      );
    }

    this.admit(actor.id);
    let calls = 0;
    let micro = 0;
    let priced = true;
    try {
      return await work({
        call: async (request) => {
          calls += 1;
          const response = await client.complete({ ...request, feature, actorUserId: actor.id });
          micro += response.estimatedCostMicroUsd;
          priced &&= response.priced;
          return response;
        },
        cost: () => ({ estimatedCostUsd: micro / 1_000_000, priced, calls }),
      });
    } catch (error: unknown) {
      throw error instanceof AiError ? aiFailureFor(error) : error;
    } finally {
      this.inFlight.delete(actor.id);
    }
  }

  private admit(actorId: string): void {
    if (this.inFlight.has(actorId)) {
      throw unavailable(
        "ai.already_working",
        "The assistant is still working on your last message. Wait for it to finish, or stop it, before sending another.",
      );
    }

    const now = this.now();
    /*
     * Kept in memory on purpose. Counting stored chat messages instead would
     * let somebody reset their allowance by deleting their chats, and this
     * file is the one place every press passes through. The cost is that a
     * restart forgives the hour and the day; the monthly budget is what still
     * holds across one.
     */
    const today = (this.presses.get(actorId) ?? []).filter(
      (moment) => now - moment < DAY_MILLISECONDS,
    );
    const refused = personLimitFailure(
      this.limit,
      {
        lastHour: today.filter((moment) => now - moment < HOUR_MILLISECONDS).length,
        lastDay: today.length,
      },
      { what: "used the assistant", instead: "or look it up yourself in the app." },
    );
    if (refused !== undefined) {
      this.presses.set(actorId, today);
      throw refused;
    }
    const recent = today.filter((moment) => now - moment < WINDOW_MILLISECONDS);
    if (recent.length >= MAX_PRESSES_PER_MINUTE) {
      this.presses.set(actorId, today);
      throw unavailable(
        "ai.slow_down",
        "That is a lot of AI messages in a minute. Wait a little before sending another.",
      );
    }
    this.presses.set(actorId, [...today, now]);
    this.inFlight.add(actorId);
  }
}

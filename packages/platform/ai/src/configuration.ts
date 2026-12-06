export type AiEnvironment = Readonly<Record<string, string | undefined>>;

/** What one million tokens cost, in US dollars. */
export interface AiTokenRates {
  readonly inputUsdPerMillion: number;
  readonly cachedInputUsdPerMillion: number;
  readonly outputUsdPerMillion: number;
}

export const AI_REASONING_EFFORTS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type AiReasoningEffort = (typeof AI_REASONING_EFFORTS)[number];

export interface AiConfiguration {
  /** Ends in the API version segment, without a trailing slash: `https://api.openai.com/v1`. */
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly timeoutMilliseconds: number;
  /** Undefined means no cap. Whole millionths of a US dollar. */
  readonly monthlyBudgetMicroUsd: number | undefined;
  /**
   * Sent as `reasoning.effort` when set, and left out when not: a model that
   * does not reason refuses the field, and the models that do each accept a
   * different subset of values.
   */
  readonly reasoningEffort: AiReasoningEffort | undefined;
  /** Set only when the operator supplied all three prices, which then beat the built-in card. */
  readonly rateOverride: AiTokenRates | undefined;
}

export class AiConfigurationError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "AiConfigurationError";
  }
}

const trimmedOrUndefined = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed;
};

const readNumber = (
  environment: AiEnvironment,
  name: string,
  options: { readonly integer: boolean },
): number | undefined => {
  const value = trimmedOrUndefined(environment[name]);
  if (value === undefined) return undefined;
  if (!/^\d+(\.\d+)?$/u.test(value) || (options.integer && value.includes("."))) {
    throw new AiConfigurationError(
      `${name} must be a ${options.integer ? "whole number" : "number"} that is not negative.`,
    );
  }
  return Number(value);
};

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

const parseBaseUrl = (raw: string, production: boolean): string => {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AiConfigurationError(
      "AI_API_URL must be a full URL such as https://api.openai.com/v1.",
    );
  }
  // A key sent over plain HTTP is a key given away. Loopback is allowed outside
  // production so a local model server can be tried without a certificate.
  const loopback = LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback && !production)) {
    throw new AiConfigurationError("AI_API_URL must use https.");
  }
  if (url.username !== "" || url.password !== "") {
    throw new AiConfigurationError("AI_API_URL must not contain a username or password.");
  }
  if (url.search !== "" || url.hash !== "") {
    throw new AiConfigurationError("AI_API_URL must not contain a query string or fragment.");
  }
  return `${url.origin}${url.pathname.replace(/\/+$/u, "")}`;
};

/**
 * Reads the provider settings, or returns undefined when AI is not set up at
 * all. Setting some of the three required values but not the rest is an error
 * rather than "off": a half-configured installation that quietly has no AI
 * buttons is a support call nobody can diagnose from the screen.
 */
export const loadAiConfiguration = (
  environment: AiEnvironment = process.env,
): AiConfiguration | undefined => {
  const baseUrl = trimmedOrUndefined(environment.AI_API_URL);
  const apiKey = trimmedOrUndefined(environment.AI_API_KEY);
  const model = trimmedOrUndefined(environment.AI_MODEL);

  if (baseUrl === undefined && apiKey === undefined && model === undefined) return undefined;

  const missing = [
    ...(baseUrl === undefined ? ["AI_API_URL"] : []),
    ...(apiKey === undefined ? ["AI_API_KEY"] : []),
    ...(model === undefined ? ["AI_MODEL"] : []),
  ];
  if (baseUrl === undefined || apiKey === undefined || model === undefined) {
    throw new AiConfigurationError(
      `AI is partly configured: ${missing.join(", ")} must also be set, or all three left unset.`,
    );
  }

  const budgetUsd = readNumber(environment, "AI_MONTHLY_BUDGET_USD", { integer: false });
  const input = readNumber(environment, "AI_PRICE_INPUT_PER_MILLION_USD", { integer: false });
  const cached = readNumber(environment, "AI_PRICE_CACHED_INPUT_PER_MILLION_USD", {
    integer: false,
  });
  const output = readNumber(environment, "AI_PRICE_OUTPUT_PER_MILLION_USD", { integer: false });
  const pricesGiven = [input, cached, output].filter((price) => price !== undefined).length;
  if (pricesGiven !== 0 && pricesGiven !== 3) {
    throw new AiConfigurationError(
      "Set all three of AI_PRICE_INPUT_PER_MILLION_USD, AI_PRICE_CACHED_INPUT_PER_MILLION_USD and AI_PRICE_OUTPUT_PER_MILLION_USD, or none.",
    );
  }

  const effort = trimmedOrUndefined(environment.AI_REASONING_EFFORT)?.toLowerCase();
  if (effort !== undefined && !(AI_REASONING_EFFORTS as readonly string[]).includes(effort)) {
    throw new AiConfigurationError(
      `AI_REASONING_EFFORT must be one of ${AI_REASONING_EFFORTS.join(", ")}, or left unset.`,
    );
  }

  return {
    baseUrl: parseBaseUrl(baseUrl, environment.NODE_ENV === "production"),
    apiKey,
    model,
    timeoutMilliseconds:
      readNumber(environment, "AI_REQUEST_TIMEOUT_MS", { integer: true }) ?? 90_000,
    reasoningEffort: effort as AiReasoningEffort | undefined,
    monthlyBudgetMicroUsd: budgetUsd === undefined ? undefined : Math.round(budgetUsd * 1_000_000),
    rateOverride:
      input === undefined || cached === undefined || output === undefined
        ? undefined
        : {
            inputUsdPerMillion: input,
            cachedInputUsdPerMillion: cached,
            outputUsdPerMillion: output,
          },
  };
};

import type { AiTokenRates } from "./configuration";

export interface AiUsage {
  /** Includes the cached part. */
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  /** Includes reasoning tokens, which are billed as output. */
  readonly outputTokens: number;
}

export interface PricedUsage {
  readonly microUsd: number;
  /** Null when no rate was known: the cost is then 0 because it is unknown, not because it is free. */
  readonly basis: string | null;
}

export const RATE_CARD_ID = "openai-2026-12-04";

/*
 * Copied from OpenAI's pricing page on 4 December 2026 from a summary of that
 * page, not from its tables, and the summary itself warned that some rows might
 * not be the live ones. Treat every figure as unconfirmed until it has been
 * compared with the provider's own dashboard, and set the three
 * AI_PRICE_*_PER_MILLION_USD variables to override a row that is wrong. An
 * estimate that is out by a constant is still useful for trend and cap; an
 * estimate nobody has been told to doubt is not.
 */
const RATE_CARD: Readonly<Record<string, AiTokenRates>> = Object.freeze({
  "gpt-6.2-astra": {
    inputUsdPerMillion: 8,
    cachedInputUsdPerMillion: 0.4,
    outputUsdPerMillion: 40,
  },
  "gpt-6.2-sol": { inputUsdPerMillion: 2, cachedInputUsdPerMillion: 0.1, outputUsdPerMillion: 10 },
  "gpt-6.1-sol": { inputUsdPerMillion: 2, cachedInputUsdPerMillion: 0.1, outputUsdPerMillion: 10 },
  "gpt-6.1-terra": {
    inputUsdPerMillion: 0.5,
    cachedInputUsdPerMillion: 0.025,
    outputUsdPerMillion: 2.5,
  },
  "gpt-6-astra": { inputUsdPerMillion: 10, cachedInputUsdPerMillion: 1, outputUsdPerMillion: 50 },
  "gpt-6-luna": {
    inputUsdPerMillion: 0.05,
    cachedInputUsdPerMillion: 0.005,
    outputUsdPerMillion: 0.25,
  },
});

/** Exposed read-only so the billing screen can show which rates its figures assume. */
export const AI_RATE_CARD = RATE_CARD;

/**
 * Finds a model's rates. A provider reports the model it actually ran, often
 * the requested name plus a date (`gpt-6.1-terra-2026-11-01`), so a card entry
 * that prefixes the name matches, and a name that merely contains one
 * (`my-gpt-6-luna-clone`) does not. No card entry may be a dash-prefix of
 * another, or the first one listed would win.
 */
export const lookupRates = (model: string): AiTokenRates | undefined => {
  const name = model.trim().toLowerCase();
  const key = Object.keys(RATE_CARD).find(
    (candidate) => name === candidate || name.startsWith(`${candidate}-`),
  );
  return key === undefined ? undefined : RATE_CARD[key];
};

/**
 * Prices one call in whole millionths of a dollar. A token at $X per million
 * costs exactly X millionths of a dollar, so the arithmetic needs no scaling.
 * The total is rounded up: an estimate that errs towards spending more is the
 * safe direction for a cap.
 */
export const priceUsage = (model: string, usage: AiUsage, override?: AiTokenRates): PricedUsage => {
  const rates = override ?? lookupRates(model);
  if (rates === undefined) return { microUsd: 0, basis: null };

  const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
  const uncached = usage.inputTokens - cached;
  const microUsd = Math.ceil(
    uncached * rates.inputUsdPerMillion +
      cached * rates.cachedInputUsdPerMillion +
      usage.outputTokens * rates.outputUsdPerMillion,
  );
  return { microUsd, basis: override === undefined ? RATE_CARD_ID : "configured" };
};

import { serviceUnavailable } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";

/**
 * How many times one person may press a paid AI button, counted over the last
 * hour and the last day.
 *
 * The monthly budget stops a bill; this stops one person, or one stuck button,
 * from spending the whole month's budget before anybody else has had a go. It
 * sits beside the budget rather than replacing it, and the numbers are
 * environment variables because the right ones depend on how many people share
 * an installation and are not something to get right by guessing in code.
 */
export interface PersonLimit {
  readonly perHour: number;
  readonly perDay: number;
}

export interface AiPersonLimits {
  readonly identify: PersonLimit;
  readonly assistant: PersonLimit;
}

export const DEFAULT_AI_PERSON_LIMITS: AiPersonLimits = Object.freeze({
  identify: Object.freeze({ perHour: 10, perDay: 50 }),
  assistant: Object.freeze({ perHour: 30, perDay: 150 }),
});

export class AiPersonLimitConfigurationError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "AiPersonLimitConfigurationError";
  }
}

/*
 * A typo such as `AI_IDENTIFY_PER_DAY=fifty` is refused rather than defaulted:
 * a limit that silently becomes the default is one nobody chose, and a limit
 * that silently becomes "none" would spend money.
 */
const readLimit = (
  environment: Readonly<Record<string, string | undefined>>,
  name: string,
  fallback: number,
): number => {
  const raw = environment[name]?.trim();

  if (raw === undefined || raw.length === 0) return fallback;

  if (!/^[1-9][0-9]{0,5}$/u.test(raw)) {
    throw new AiPersonLimitConfigurationError(`${name} must be a whole number above zero.`);
  }

  return Number(raw);
};

export const loadAiPersonLimits = (
  environment: Readonly<Record<string, string | undefined>> = process.env,
): AiPersonLimits => {
  const identify = {
    perHour: readLimit(
      environment,
      "AI_IDENTIFY_PER_HOUR",
      DEFAULT_AI_PERSON_LIMITS.identify.perHour,
    ),
    perDay: readLimit(environment, "AI_IDENTIFY_PER_DAY", DEFAULT_AI_PERSON_LIMITS.identify.perDay),
  };
  const assistant = {
    perHour: readLimit(
      environment,
      "AI_ASSISTANT_PER_HOUR",
      DEFAULT_AI_PERSON_LIMITS.assistant.perHour,
    ),
    perDay: readLimit(
      environment,
      "AI_ASSISTANT_PER_DAY",
      DEFAULT_AI_PERSON_LIMITS.assistant.perDay,
    ),
  };

  if (identify.perHour > identify.perDay || assistant.perHour > assistant.perDay) {
    throw new AiPersonLimitConfigurationError(
      "An hourly AI limit cannot be higher than the daily one.",
    );
  }

  return { identify, assistant };
};

export interface RecentUse {
  readonly lastHour: number;
  readonly lastDay: number;
}

export const HOUR_MILLISECONDS = 60 * 60 * 1_000;
export const DAY_MILLISECONDS = 24 * HOUR_MILLISECONDS;

const times = (count: number): string => `${String(count)} ${count === 1 ? "time" : "times"}`;

/**
 * The refusal, in words a stockroom would use. `what` finishes "You have
 * already …" and `instead` says what to do meanwhile, because a limit that
 * leaves somebody stuck is worse than none.
 */
export const personLimitFailure = (
  limit: PersonLimit,
  use: RecentUse,
  words: { readonly what: string; readonly instead: string },
): ApplicationFailureException | undefined => {
  if (use.lastHour >= limit.perHour) {
    return new ApplicationFailureException(
      serviceUnavailable({
        code: "ai.person_limit_hour",
        detail: `You have already ${words.what} ${times(limit.perHour)} in the last hour. Try again later, ${words.instead}`,
      }),
    );
  }

  if (use.lastDay >= limit.perDay) {
    return new ApplicationFailureException(
      serviceUnavailable({
        code: "ai.person_limit_day",
        detail: `You have already ${words.what} ${times(limit.perDay)} in the last 24 hours. Try again tomorrow, ${words.instead} An administrator can raise the limit.`,
      }),
    );
  }

  return undefined;
};

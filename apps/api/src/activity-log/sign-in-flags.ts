/*
 * What makes a sign-in worth a second look, worked out from the same person's
 * earlier ones. All three are prompts to ask a question, not findings, and each
 * stays quiet until there is enough history to compare against: the first
 * sign-in on an account is never "new" to anything.
 */

export interface PriorSignIn {
  readonly occurredAt: Date;
  readonly deviceLabel: string;
  readonly ipAddress: string;
}

export interface SignInFlags {
  readonly newBrowser: boolean;
  readonly newNetwork: boolean;
  readonly unusualHour: boolean;
}

/** Too few to know what normal looks like; below this, the hour is never called unusual. */
export const MINIMUM_HISTORY_FOR_HOUR = 5;

/**
 * The first three parts of an address. A phone moves between addresses on the
 * same mobile network all day, so comparing whole addresses would flag every
 * engineer every morning. An IPv4-mapped IPv6 address is unwrapped first or
 * every visitor would share the same "::ffff" prefix and nothing would ever be new.
 */
export function networkOf(ipAddress: string): string {
  const address = ipAddress.replace(/^::ffff:/i, "");
  return address.includes(":")
    ? address.split(":").slice(0, 3).join(":")
    : address.split(".").slice(0, 3).join(".");
}

const LONDON_HOUR = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  hour: "numeric",
  hourCycle: "h23",
});

/** Eleven at night to five in the morning, in the business's own time zone. */
export function isNightHour(moment: Date): boolean {
  const hour = Number(LONDON_HOUR.format(moment));
  return hour >= 23 || hour < 5;
}

export function signInFlags(
  prior: readonly PriorSignIn[],
  current: { readonly deviceLabel: string; readonly ipAddress: string; readonly at: Date },
): SignInFlags {
  if (prior.length === 0) {
    return { newBrowser: false, newNetwork: false, unusualHour: false };
  }

  const network = networkOf(current.ipAddress);

  return {
    newBrowser: !prior.some((earlier) => earlier.deviceLabel === current.deviceLabel),
    newNetwork: !prior.some((earlier) => networkOf(earlier.ipAddress) === network),
    unusualHour:
      prior.length >= MINIMUM_HISTORY_FOR_HOUR &&
      isNightHour(current.at) &&
      !prior.some((earlier) => isNightHour(earlier.occurredAt)),
  };
}

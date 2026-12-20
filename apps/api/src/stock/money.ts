import type { Quantity } from "./quantity";

/**
 * Money is held as a whole number of ten-thousandths of a pound, matching the
 * numeric(12,4) columns, so a total of a thousand washers at 0.0312 each is
 * exactly 31.2000 and not 31.200000000000003.
 */
const SCALE = 10_000n;

const MONEY_PATTERN = /^\d{1,8}(\.\d{1,4})?$/u;

/** Parses untrusted input; null rather than throwing so the caller can word the refusal. */
export function parseMoney(input: string): bigint | null {
  const text = input.trim();

  if (!MONEY_PATTERN.test(text)) {
    return null;
  }

  const [whole = "0", fraction = ""] = text.split(".");

  return BigInt(whole) * SCALE + BigInt(fraction.padEnd(4, "0"));
}

export function formatMoney(amount: bigint): string {
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const whole = absolute / SCALE;
  const fraction = String(absolute % SCALE).padStart(4, "0");

  return `${negative ? "-" : ""}${String(whole)}.${fraction}`;
}

/** A quantity of a part at a cost per unit, rounded to the nearest ten-thousandth. */
export function costOf(quantity: Quantity, unitCost: string): bigint {
  const cost = parseMoney(unitCost) ?? 0n;
  /* A quantity is already a whole number of thousandths, so this product is exact before rounding. */
  const thousandths = BigInt(quantity);
  const product = thousandths * cost;

  return (product + (product >= 0n ? 500n : -500n)) / 1_000n;
}

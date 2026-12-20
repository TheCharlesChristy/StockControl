/**
 * Costs reach the browser as exact decimal strings in pounds, such as
 * "0.6200". They are only ever formatted here, never added up, so there is no
 * floating-point sum to go wrong; the server does the arithmetic.
 */

/** Two decimals normally, up to four when a part really costs 0.0312. */
export function formatPounds(value: string): string {
  const [whole = "0", fraction = ""] = value.split(".");
  const negative = whole.startsWith("-");
  const digits = negative ? whole.slice(1) : whole;
  const trimmed = fraction.replace(/0+$/u, "");
  const decimals = trimmed.length <= 2 ? trimmed.padEnd(2, "0") : trimmed;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/gu, ",");

  return `${negative ? "-" : ""}£${grouped}.${decimals}`;
}

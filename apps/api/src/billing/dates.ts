/**
 * Everything on the billing page is bucketed by UTC day, because that is what
 * both providers report in. Working in `YYYY-MM-DD` strings keeps a local time
 * zone from shifting a day's spend into its neighbour.
 */

const DAY_MS = 86_400_000;

export function utcDay(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  return utcDay(new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS));
}

export function startOfDay(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

export function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

export function nextMonthStart(day: string): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  return month === 12
    ? `${String(year + 1)}-01-01`
    : `${String(year)}-${String(month + 1).padStart(2, "0")}-01`;
}

/** The last `days` days ending today, oldest first. */
export function trailingDays(now: Date, days: number): readonly string[] {
  const today = utcDay(now);
  return Array.from({ length: days }, (_, index) => addDays(today, index - (days - 1)));
}

/** Whole days from `from` up to but not including `to`. */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS,
  );
}

/** How much of the UTC day has gone, from 0 to 1. */
export function fractionOfDayElapsed(now: Date): number {
  const elapsed = now.getTime() - startOfDay(utcDay(now)).getTime();
  return Math.min(1, Math.max(0, elapsed / DAY_MS));
}

/**
 * Millionths of a dollar, which is the precision the AI ledger records. A
 * single AI request can cost a fiftieth of a cent, so rounding any coarser
 * here would make a month of light use read as zero; how many digits to show
 * is the screen's decision.
 */
export function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

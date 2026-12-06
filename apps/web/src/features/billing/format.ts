/**
 * Money on this page ranges from a fiftieth of a cent (one AI request) to tens
 * of dollars (a month of hosting), so the number of decimals follows the size
 * of the figure instead of being fixed.
 */
export function formatUsd(value: number): string {
  if (value === 0) {
    return "$0.00";
  }
  const magnitude = Math.abs(value);
  if (magnitude < 0.01) {
    return `$${value.toFixed(4)}`;
  }
  if (magnitude < 100) {
    return `$${value.toFixed(2)}`;
  }
  return `$${Math.round(value).toLocaleString("en-GB")}`;
}

export function formatCount(value: number): string {
  return Math.round(value).toLocaleString("en-GB");
}

export function formatPercent(fraction: number): string {
  const percent = fraction * 100;
  return `${percent < 10 && percent > 0 ? percent.toFixed(1) : String(Math.round(percent))}%`;
}

/** `2026-12-04` as "4 Dec", without involving the viewer's time zone. */
export function formatDay(day: string): string {
  const [, month, date] = day.split("-");
  const names = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${String(Number(date))} ${names[Number(month) - 1] ?? ""}`.trim();
}

/** Feature slugs are written for code (`stock_capture_identify`); this is for people. */
export function featureLabel(slug: string): string {
  const words = slug.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

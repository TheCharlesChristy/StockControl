/**
 * Reports are read-only tables, built once on the server for each question and
 * shown, downloaded and printed through one shared path. Office and Admin only:
 * they carry prices and what the business spends.
 */

export const reportIds = [
  "stock-value",
  "job-materials",
  "usage",
  "low-stock",
  "movements",
  "closed-job-stock",
] as const;

export type ReportId = (typeof reportIds)[number];

export type ReportColumnKind = "text" | "quantity" | "money" | "date";

export interface ReportColumn {
  readonly key: string;
  readonly label: string;
  /** How the screen formats a cell. The CSV always carries the plain value. */
  readonly kind: ReportColumnKind;
}

export interface ReportView {
  readonly id: ReportId;
  readonly title: string;
  readonly description: string;
  /** The dates actually used, as YYYY-MM-DD; null for a report that is always "now". */
  readonly from: string | null;
  readonly to: string | null;
  readonly columns: readonly ReportColumn[];
  readonly rows: readonly (readonly string[])[];
  /** One cell per column, for a report that adds up; null otherwise. */
  readonly totals: readonly string[] | null;
  /** Plain-English caveats, such as parts left out of a total for having no cost. */
  readonly notes: readonly string[];
  /** The row limit was hit, so the table is not complete. Narrow the dates. */
  readonly truncated: boolean;
}

export interface ReportQuery {
  readonly from?: string;
  readonly to?: string;
  /** Stock value only: one store or van. */
  readonly locationId?: string;
}

export interface ReportSummary {
  readonly id: ReportId;
  readonly title: string;
  readonly description: string;
  /** Whether the dates on screen change this report. */
  readonly usesDates: boolean;
}

export const MAX_REPORT_ROWS = 20_000;

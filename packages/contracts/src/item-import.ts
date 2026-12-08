/**
 * Importing a parts list from a spreadsheet. The same endpoint shape serves
 * the preview and the import, so what the preview showed is what the import
 * does: the server re-checks the whole file on both, and never believes a
 * result the browser computed.
 */

export const IMPORT_MAX_ROWS = 5000;

/** What the importer will do with one row of the file. */
export type ImportRowOutcome = "Ready" | "Skipped" | "Problem";

export interface ImportRowView {
  /** The row's number in the spreadsheet, counting the header as row 1. */
  readonly row: number;
  readonly name: string;
  readonly partNumber: string | null;
  readonly openingQuantity: string | null;
  readonly locationName: string | null;
  readonly outcome: ImportRowOutcome;
  /** Plain English, present for every Skipped or Problem row. */
  readonly reason: string | null;
}

export interface ItemImportPreview {
  readonly ready: number;
  readonly skipped: number;
  readonly problems: number;
  readonly withOpeningQuantity: number;
  readonly rows: readonly ImportRowView[];
  /** Set when the file itself cannot be read, for example no name column. */
  readonly fileProblem: string | null;
}

export interface ItemImportResult {
  readonly created: number;
  readonly openingQuantities: number;
  readonly skipped: number;
  readonly problems: number;
}

export interface ItemImportRequest {
  readonly csv: string;
}

/** Columns the importer reads, in the order the template lists them. */
export const itemImportColumns = [
  "Name",
  "Unit",
  "Part number",
  "Barcode",
  "Low stock level",
  "Location",
  "Opening quantity",
] as const;

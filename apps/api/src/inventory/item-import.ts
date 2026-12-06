import {
  IMPORT_MAX_ROWS,
  type ImportRowOutcome,
  type ImportRowView,
  type ItemImportPreview,
} from "@stockcontrol/contracts";

import {
  formatQuantity,
  isNegative,
  isZero,
  parseQuantity,
  type Quantity,
} from "../stock/quantity";
import { parseCsv } from "./csv-parser";

/*
 * Pure rules for an imported parts list: what a row means, and whether it can
 * be imported. Nothing here touches the database, so a preview and the real
 * import cannot disagree about a row.
 */

export interface ImportLocation {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

export interface ExistingCatalogue {
  /** Upper-cased references, barcodes and part numbers already in use. */
  readonly codes: ReadonlySet<string>;
  /** Lower-cased names of items that carry neither a barcode nor a part number. */
  readonly bareNames: ReadonlySet<string>;
}

export interface PlannedItem {
  readonly name: string;
  readonly unit: string;
  readonly partNumber: string | null;
  readonly barcode: string | null;
  readonly lowStockThreshold: string | null;
  readonly locationId: string | null;
  readonly openingQuantity: string | null;
}

export interface ImportPlan {
  readonly preview: ItemImportPreview;
  readonly items: readonly PlannedItem[];
}

type Field = "name" | "unit" | "partNumber" | "barcode" | "lowStock" | "location" | "quantity";

/** Header spellings a spreadsheet is likely to use, compared without spaces or case. */
const HEADER_ALIASES: Readonly<Record<string, Field>> = {
  name: "name",
  itemname: "name",
  item: "name",
  description: "name",
  unit: "unit",
  uom: "unit",
  unitofmeasure: "unit",
  partnumber: "partNumber",
  partno: "partNumber",
  partnum: "partNumber",
  sku: "partNumber",
  barcode: "barcode",
  ean: "barcode",
  lowstocklevel: "lowStock",
  lowstock: "lowStock",
  reorderlevel: "lowStock",
  minimum: "lowStock",
  location: "location",
  store: "location",
  openingquantity: "quantity",
  openingqty: "quantity",
  openingstock: "quantity",
  quantity: "quantity",
  qty: "quantity",
};

const DEFAULT_UNIT = "ea";

function emptyPreview(fileProblem: string): ItemImportPreview {
  return { ready: 0, skipped: 0, problems: 0, withOpeningQuantity: 0, rows: [], fileProblem };
}

/** A phone or a European spreadsheet writes 1,5 for one and a half. */
function normaliseQuantityText(text: string): string {
  return /^-?\d+,\d+$/u.test(text) ? text.replace(",", ".") : text;
}

function readQuantity(text: string): Quantity | null {
  const parsed = parseQuantity(normaliseQuantityText(text.trim()));
  return parsed === null || isNegative(parsed) ? null : parsed;
}

function orNull(text: string | undefined): string | null {
  const trimmed = (text ?? "").trim();
  return trimmed.length === 0 ? null : trimmed;
}

export function planItemImport(
  csv: string,
  locations: readonly ImportLocation[],
  existing: ExistingCatalogue,
): ImportPlan {
  const records = parseCsv(csv);
  const header = records[0];

  if (header === undefined) {
    return {
      preview: emptyPreview("That file is empty. Download the template and fill it in."),
      items: [],
    };
  }

  const columns = new Map<Field, number>();
  header.forEach((title, index) => {
    const field = HEADER_ALIASES[title.toLowerCase().replaceAll(/[^a-z]/gu, "")];
    if (field !== undefined && !columns.has(field)) columns.set(field, index);
  });

  if (!columns.has("name")) {
    return {
      preview: emptyPreview(
        'There is no "Name" column in the first row. Download the template to see the columns.',
      ),
      items: [],
    };
  }

  const dataRecords = records.slice(1);

  if (dataRecords.length > IMPORT_MAX_ROWS) {
    return {
      preview: emptyPreview(
        `That file has ${String(dataRecords.length)} rows. Import up to ${String(IMPORT_MAX_ROWS)} at a time.`,
      ),
      items: [],
    };
  }

  const cell = (record: readonly string[], field: Field): string | null => {
    const index = columns.get(field);
    return index === undefined ? null : orNull(record[index]);
  };

  const rows: ImportRowView[] = [];
  const items: PlannedItem[] = [];
  const seenCodes = new Map<string, number>();
  const seenBareNames = new Map<string, number>();

  dataRecords.forEach((record, index) => {
    const row = index + 2;
    const name = cell(record, "name");
    const partNumber = cell(record, "partNumber");
    const barcode = cell(record, "barcode");
    const unit = cell(record, "unit") ?? DEFAULT_UNIT;
    const lowStockText = cell(record, "lowStock");
    const locationText = cell(record, "location");
    const quantityText = cell(record, "quantity");

    const view = (outcome: ImportRowOutcome, reason: string | null): void => {
      rows.push({
        row,
        name: name ?? "",
        partNumber,
        openingQuantity: quantityText,
        locationName: locationText,
        outcome,
        reason,
      });
    };

    const problem = (reason: string): void => view("Problem", reason);

    if (name === null) return problem("Enter an item name");
    if (name.length > 200) return problem("The name is longer than 200 characters");
    if (unit.length > 20) return problem("The unit is longer than 20 characters");
    if ((partNumber?.length ?? 0) > 80)
      return problem("The part number is longer than 80 characters");
    if ((barcode?.length ?? 0) > 80) return problem("The barcode is longer than 80 characters");

    let lowStockThreshold: string | null = null;
    if (lowStockText !== null) {
      const parsed = readQuantity(lowStockText);
      if (parsed === null) return problem("Low stock level is not a number");
      lowStockThreshold = formatQuantity(parsed);
    }

    let locationId: string | null = null;
    let openingQuantity: string | null = null;

    if (quantityText !== null) {
      const parsed = readQuantity(quantityText);
      if (parsed === null) return problem("Quantity is not a number");

      if (!isZero(parsed)) {
        if (locationText === null) return problem("Add a location for the opening quantity");

        const wanted = locationText.toLowerCase();
        const matches = locations.filter(
          (location) =>
            location.code.toLowerCase() === wanted || location.name.toLowerCase() === wanted,
        );

        if (matches.length === 0) return problem("No such location");
        if (matches.length > 1)
          return problem("More than one location has that name. Use its code");

        locationId = matches[0]?.id ?? null;
        openingQuantity = formatQuantity(parsed);
      }
    }

    const codes = [partNumber, barcode].flatMap((code) =>
      code === null ? [] : [code.toUpperCase()],
    );
    const bareName = codes.length === 0 ? name.toLowerCase() : null;

    for (const code of codes) {
      const earlier = seenCodes.get(code);
      if (earlier !== undefined) {
        return view("Skipped", `Already in the file (row ${String(earlier)})`);
      }
    }

    if (bareName !== null) {
      const earlier = seenBareNames.get(bareName);
      if (earlier !== undefined) {
        return view("Skipped", `Already in the file (row ${String(earlier)})`);
      }
    }

    if (
      codes.some((code) => existing.codes.has(code)) ||
      (bareName !== null && existing.bareNames.has(bareName))
    ) {
      return view("Skipped", "Already in your catalogue");
    }

    for (const code of codes) seenCodes.set(code, row);
    if (bareName !== null) seenBareNames.set(bareName, row);

    items.push({ name, unit, partNumber, barcode, lowStockThreshold, locationId, openingQuantity });
    view("Ready", null);
  });

  const count = (outcome: ImportRowOutcome): number =>
    rows.filter((row) => row.outcome === outcome).length;

  return {
    preview: {
      ready: count("Ready"),
      skipped: count("Skipped"),
      problems: count("Problem"),
      withOpeningQuantity: items.filter((item) => item.openingQuantity !== null).length,
      rows,
      fileProblem: null,
    },
    items,
  };
}

import {
  validationFailed,
  type ItemImportPreview,
  type ItemImportResult,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";

import { listLocations } from "../persistence/read-models";
import { parseQuantity } from "../stock/quantity";
import { createItemInTransaction } from "./catalogue-writer";
import { planItemImport, type ExistingCatalogue, type ImportPlan } from "./item-import";
import type { StockService } from "./stock.service";

const SCHEMA = "stockcontrol" as const;

export interface ImportActor {
  readonly actorUserId: string;
  readonly scopeActivityToActor: boolean;
}

export class ItemImportService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly stock: StockService,
  ) {}

  /** Reads the whole file and says what an import would do. Writes nothing. */
  public async preview(csv: string): Promise<ItemImportPreview> {
    return (await this.plan(csv)).preview;
  }

  /**
   * Imports every row the preview called Ready, in one transaction, so a failure
   * part-way leaves nothing behind. The file is checked again here: the browser's
   * copy of the preview may be minutes old, and another person may have added
   * the same part since.
   */
  public async importItems(csv: string, actor: ImportActor): Promise<ItemImportResult> {
    const { preview, items } = await this.plan(csv);

    if (preview.fileProblem !== null) {
      throw new ApplicationFailureException(validationFailed({ csv: [preview.fileProblem] }));
    }

    await this.database.transaction().execute(async (tx) => {
      for (const item of items) {
        const { id } = await createItemInTransaction(tx, {
          reference: null,
          name: item.name,
          unit: item.unit,
          barcode: item.barcode,
          partNumber: item.partNumber,
          lowStockThreshold: item.lowStockThreshold,
        });

        if (item.locationId !== null && item.openingQuantity !== null) {
          const quantity = parseQuantity(item.openingQuantity);

          if (quantity !== null) {
            await this.stock.receiveInTransaction(tx, {
              ...actor,
              itemId: id,
              locationId: item.locationId,
              quantity,
              openingCount: true,
            });
          }
        }
      }
    });

    return {
      created: items.length,
      openingQuantities: preview.withOpeningQuantity,
      skipped: preview.skipped,
      problems: preview.problems,
    };
  }

  private async plan(csv: string): Promise<ImportPlan> {
    const [locations, catalogue] = await Promise.all([
      listLocations(this.database, { activeOnly: true }),
      this.existing(),
    ]);

    return planItemImport(
      csv,
      locations.filter((location) => location.kind === "Store"),
      catalogue,
    );
  }

  private async existing(): Promise<ExistingCatalogue> {
    const rows = await this.database
      .withSchema(SCHEMA)
      .selectFrom("items")
      .select(["reference", "name", "barcode", "part_number"])
      .execute();

    const codes = new Set<string>();
    const bareNames = new Set<string>();

    for (const row of rows) {
      codes.add(row.reference.toUpperCase());
      if (row.barcode !== null) codes.add(row.barcode.toUpperCase());
      if (row.part_number !== null) codes.add(row.part_number.toUpperCase());
      if (row.barcode === null && row.part_number === null) bareNames.add(row.name.toLowerCase());
    }

    return { codes, bareNames };
  }
}

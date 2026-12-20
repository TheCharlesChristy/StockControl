import type {
  ImageUploadRequest,
  ItemDetailView,
  ItemListResponse,
  LocationView,
  TransactionListResponse,
} from "@stockcontrol/contracts";
import { resourceUnavailable, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";

import {
  createItemInTransaction as insertItemRow,
  duplicateOrRethrow,
  requireValidMoney,
  type CatalogueTransaction,
} from "./catalogue-writer";
import {
  findItemByCode,
  findItemDetail,
  listItems,
  listLocations,
  listTransactions,
  type ItemDetailOptions,
  type ItemQuery,
  type TransactionQuery,
} from "../persistence/read-models";
import { parseQuantity } from "../stock/quantity";
import type { PhotosService } from "../media/photos.service";

const SCHEMA = "stockcontrol" as const;

export interface NewItem {
  readonly reference: string | null;
  readonly name: string;
  readonly unit: string;
  readonly barcode: string | null;
  readonly partNumber: string | null;
  readonly lowStockThreshold: string | null;
  readonly unitCost?: string | null | undefined;
}

export interface NewLocation {
  readonly code: string;
  readonly name: string;
}

/** Only the fields that were supplied are changed. */
export interface ItemEdit {
  readonly name?: string | undefined;
  readonly unit?: string | undefined;
  readonly barcode?: string | null | undefined;
  readonly partNumber?: string | null | undefined;
  readonly lowStockThreshold?: string | null | undefined;
  readonly unitCost?: string | null | undefined;
  readonly isActive?: boolean | undefined;
}

export class CatalogueService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly photos: PhotosService,
  ) {}

  public async uploadItemPhoto(
    itemId: string,
    actorUserId: string,
    input: ImageUploadRequest,
    viewer: ItemDetailOptions,
  ): Promise<ItemDetailView> {
    await this.photos.saveItemPhoto(itemId, actorUserId, input);
    return this.requireDetail(itemId, viewer);
  }

  public async deleteItemPhoto(
    itemId: string,
    photoId: string,
    viewer: ItemDetailOptions,
  ): Promise<ItemDetailView> {
    await this.photos.deleteItemPhoto(itemId, photoId);
    return this.requireDetail(itemId, viewer);
  }

  public async uploadItemPhotoInTransaction(
    tx: CatalogueTransaction,
    itemId: string,
    actorUserId: string,
    input: ImageUploadRequest,
    viewer: ItemDetailOptions,
  ): Promise<{ readonly item: ItemDetailView; readonly photoId: string }> {
    const { photoId } = await this.photos.saveItemPhotoInTransaction(
      tx,
      itemId,
      actorUserId,
      input,
    );
    return { item: await this.detailInTransaction(tx, itemId, viewer), photoId };
  }

  /**
   * Returns the object key alongside the item so the caller can delete the
   * underlying storage object only after its own transaction has committed —
   * see `PhotosService.deleteItemPhotoInTransaction`.
   */
  public async deleteItemPhotoInTransaction(
    tx: CatalogueTransaction,
    itemId: string,
    photoId: string,
    viewer: ItemDetailOptions,
  ): Promise<{ readonly item: ItemDetailView; readonly objectKey: string }> {
    const { objectKey } = await this.photos.deleteItemPhotoInTransaction(tx, itemId, photoId);
    return { item: await this.detailInTransaction(tx, itemId, viewer), objectKey };
  }

  public async setItemPhotoCover(
    itemId: string,
    photoId: string,
    viewer: ItemDetailOptions,
  ): Promise<ItemDetailView> {
    await this.photos.setCover(itemId, photoId);
    return this.requireDetail(itemId, viewer);
  }

  public async listItems(query: ItemQuery): Promise<ItemListResponse> {
    const { rows, total } = await listItems(this.database, query);

    return { rows, total, limit: query.limit, offset: query.offset };
  }

  public async listTransactions(query: TransactionQuery): Promise<TransactionListResponse> {
    const { rows, total } = await listTransactions(this.database, query);

    return { rows, total, limit: query.limit, offset: query.offset };
  }

  public listLocations(query?: {
    readonly limit?: number;
    readonly offset?: number;
    readonly activeOnly?: boolean;
  }): Promise<readonly LocationView[]> {
    return listLocations(this.database, query);
  }

  public async createItem(input: NewItem, viewer: ItemDetailOptions): Promise<ItemDetailView> {
    const { id } = await this.database.transaction().execute((tx) => insertItemRow(tx, input));

    const item = await findItemDetail(this.database, id, viewer);

    if (item === undefined) {
      throw new ApplicationFailureException(
        resourceUnavailable({ detail: "The new item could not be read back." }),
      );
    }

    return item;
  }

  public async createItemInTransaction(
    tx: CatalogueTransaction,
    input: NewItem,
    viewer: ItemDetailOptions,
  ): Promise<ItemDetailView> {
    const { id } = await insertItemRow(tx, input);
    const item = await findItemDetail(tx, id, viewer);

    if (item === undefined) {
      throw new ApplicationFailureException(
        resourceUnavailable({ detail: "The new item could not be read back." }),
      );
    }

    return item;
  }

  /**
   * Editing an item never touches its reference or its history. Archiving is
   * `isActive: false`: the item stops being usable in stock operations but its
   * balances and transactions stay exactly where they are.
   */
  public async updateItem(
    itemId: string,
    edit: ItemEdit,
    viewer: ItemDetailOptions,
  ): Promise<ItemDetailView> {
    return this.updateItemOn(this.database, itemId, edit, viewer);
  }

  public updateItemInTransaction(
    tx: CatalogueTransaction,
    itemId: string,
    edit: ItemEdit,
    viewer: ItemDetailOptions,
  ): Promise<ItemDetailView> {
    return this.updateItemOn(tx, itemId, edit, viewer);
  }

  /** Reorders an item's photos so the chosen one is its cover. */
  public async setItemPhotoCoverInTransaction(
    tx: CatalogueTransaction,
    itemId: string,
    photoId: string,
    viewer: ItemDetailOptions,
  ): Promise<ItemDetailView> {
    await this.photos.setCoverInTransaction(tx, itemId, photoId);
    const item = await findItemDetail(tx, itemId, viewer);

    if (item === undefined) {
      throw new ApplicationFailureException(
        resourceUnavailable({ detail: "That item was not found." }),
      );
    }

    return item;
  }

  private async updateItemOn(
    database: Kysely<StockControlDatabase> | CatalogueTransaction,
    itemId: string,
    edit: ItemEdit,
    viewer: ItemDetailOptions,
  ): Promise<ItemDetailView> {
    if (
      edit.lowStockThreshold !== undefined &&
      edit.lowStockThreshold !== null &&
      parseQuantity(edit.lowStockThreshold) === null
    ) {
      throw new ApplicationFailureException(
        validationFailed({ lowStockThreshold: ["Enter a quantity or leave it blank."] }),
      );
    }

    requireValidMoney(edit.unitCost);

    const changes = {
      ...(edit.name === undefined ? {} : { name: edit.name }),
      ...(edit.unit === undefined ? {} : { unit: edit.unit }),
      ...(edit.barcode === undefined ? {} : { barcode: edit.barcode }),
      ...(edit.partNumber === undefined ? {} : { part_number: edit.partNumber }),
      ...(edit.lowStockThreshold === undefined
        ? {}
        : { low_stock_threshold: edit.lowStockThreshold }),
      ...(edit.unitCost === undefined ? {} : { unit_cost: edit.unitCost }),
      ...(edit.isActive === undefined ? {} : { is_active: edit.isActive }),
    };

    if (Object.keys(changes).length > 0) {
      try {
        await database
          .withSchema(SCHEMA)
          .updateTable("items")
          .set({ ...changes, updated_at: new Date() })
          .where("id", "=", itemId)
          .execute();
      } catch (error: unknown) {
        throw duplicateOrRethrow(error, {
          items_barcode_key: { barcode: ["That barcode already belongs to another item."] },
        });
      }
    }

    const item = await findItemDetail(database, itemId, viewer);

    if (item === undefined) {
      throw new ApplicationFailureException(
        resourceUnavailable({ detail: "That item was not found." }),
      );
    }

    return item;
  }

  /** Resolves a scanned or typed code to an item id. */
  public findByCode(code: string): Promise<{ readonly id: string } | undefined> {
    return findItemByCode(this.database, code);
  }

  private async requireDetail(itemId: string, viewer: ItemDetailOptions): Promise<ItemDetailView> {
    return this.detailInTransaction(this.database, itemId, viewer);
  }

  private async detailInTransaction(
    database: Kysely<StockControlDatabase> | CatalogueTransaction,
    itemId: string,
    viewer: ItemDetailOptions,
  ): Promise<ItemDetailView> {
    const item = await findItemDetail(database, itemId, viewer);
    if (item === undefined) {
      throw new ApplicationFailureException(
        resourceUnavailable({ detail: "That item was not found." }),
      );
    }
    return item;
  }
}

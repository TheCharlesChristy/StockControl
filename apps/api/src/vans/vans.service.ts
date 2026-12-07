import { randomUUID } from "node:crypto";

import type {
  VanDetailView,
  VanDriverView,
  VanLevelInput,
  VanLineView,
  VanSummaryView,
} from "@stockcontrol/contracts";
import { MAX_VAN_LEVELS, permissionDenied, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely, Transaction } from "kysely";

import { notFound } from "../inventory/stock-writer";
import {
  ZERO,
  formatQuantity,
  parseQuantity,
  quantityFromDatabase,
  subtract,
} from "../stock/quantity";

type Database = Kysely<StockControlDatabase> | Transaction<StockControlDatabase>;

const SCHEMA = "stockcontrol";

/**
 * Who is asking. An engineer sees the vans they drive and nobody else's; the
 * office sees every van, because restocking them is the office's job.
 */
export interface VanViewer {
  readonly userId: string;
  readonly seesEveryVan: boolean;
}

interface VanRow {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly is_active: boolean;
}

/**
 * Vans are locations of their own kind with no map shape, so they never
 * appear in the map editor and the map's save logic never touches them. What a
 * van should hold is a list of usual levels; the gap between that and what it
 * holds is what an engineer asks the office to top up.
 */
export class VansService {
  public constructor(private readonly database: Kysely<StockControlDatabase>) {}

  public async list(viewer: VanViewer): Promise<readonly VanSummaryView[]> {
    return this.summaries(this.database, viewer);
  }

  public async detail(id: string, viewer: VanViewer): Promise<VanDetailView> {
    await this.requireAccess(this.database, id, viewer);
    return this.detailOf(this.database, id, viewer);
  }

  public async create(
    input: { readonly name: string; readonly copyLevelsFromVanId: string | null },
    viewer: VanViewer,
  ): Promise<VanDetailView> {
    const name = input.name.trim();

    if (name.length === 0) {
      throw new ApplicationFailureException(validationFailed({ name: ["Give the van a name."] }));
    }

    return this.database.transaction().execute(async (tx) => {
      const id = randomUUID();
      const code = await this.nextCode(tx);

      try {
        await tx
          .withSchema(SCHEMA)
          .insertInto("locations")
          .values({
            id,
            code,
            name,
            kind: "Van",
            job_id: null,
            is_active: true,
            map_id: null,
            geometry: null,
            z_order: 0,
            search_aliases: JSON.stringify([]),
            derived_parent_id: null,
            archived_at: null,
          })
          .execute();
      } catch (error: unknown) {
        if ((error as { readonly code?: string }).code === "23505") {
          throw new ApplicationFailureException(
            validationFailed({ name: ["That van code is already in use. Try again."] }),
          );
        }
        throw error;
      }

      if (input.copyLevelsFromVanId !== null) {
        await this.requireVan(tx, input.copyLevelsFromVanId);
        const source = await tx
          .withSchema(SCHEMA)
          .selectFrom("van_levels")
          .select(["item_id", "level"])
          .where("van_location_id", "=", input.copyLevelsFromVanId)
          .execute();

        if (source.length > 0) {
          await tx
            .withSchema(SCHEMA)
            .insertInto("van_levels")
            .values(
              source.map((row) => ({
                van_location_id: id,
                item_id: row.item_id,
                level: row.level,
              })),
            )
            .execute();
        }
      }

      return this.detailOf(tx, id, viewer);
    });
  }

  public async update(
    id: string,
    patch: { readonly name?: string | undefined; readonly isActive?: boolean | undefined },
    viewer: VanViewer,
  ): Promise<VanDetailView> {
    await this.requireVan(this.database, id);
    const name = patch.name?.trim();

    if (name !== undefined && name.length === 0) {
      throw new ApplicationFailureException(validationFailed({ name: ["Give the van a name."] }));
    }

    if (patch.isActive === false) {
      const holding = await this.database
        .withSchema(SCHEMA)
        .selectFrom("stock_levels")
        .select("item_id")
        .where("location_id", "=", id)
        .where("quantity", ">", "0")
        .executeTakeFirst();

      if (holding !== undefined) {
        throw new ApplicationFailureException(
          validationFailed({
            isActive: ["This van still holds stock. Move it to a store before retiring the van."],
          }),
        );
      }
    }

    await this.database
      .withSchema(SCHEMA)
      .updateTable("locations")
      .set({
        ...(name === undefined ? {} : { name }),
        ...(patch.isActive === undefined ? {} : { is_active: patch.isActive }),
        updated_at: new Date(),
      })
      .where("id", "=", id)
      .execute();

    return this.detailOf(this.database, id, viewer);
  }

  /** Replaces the drivers as a set, so the screen can send exactly what it shows. */
  public async setDrivers(
    id: string,
    userIds: readonly string[],
    assignedByUserId: string,
    viewer: VanViewer,
  ): Promise<VanDetailView> {
    const unique = [...new Set(userIds)];

    return this.database.transaction().execute(async (tx) => {
      await this.requireVan(tx, id);

      if (unique.length > 0) {
        const found = await tx
          .withSchema(SCHEMA)
          .selectFrom("users")
          .select("id")
          .where("id", "in", unique)
          .where("is_active", "=", true)
          .execute();

        if (found.length !== unique.length) {
          throw new ApplicationFailureException(
            validationFailed({ userIds: ["Choose people who have an active account."] }),
          );
        }
      }

      await tx
        .withSchema(SCHEMA)
        .deleteFrom("van_assignments")
        .where("van_location_id", "=", id)
        .execute();

      if (unique.length > 0) {
        await tx
          .withSchema(SCHEMA)
          .insertInto("van_assignments")
          .values(
            unique.map((userId) => ({
              van_location_id: id,
              user_id: userId,
              assigned_by_user_id: assignedByUserId,
            })),
          )
          .execute();
      }

      return this.detailOf(tx, id, viewer);
    });
  }

  /** Replaces the usual levels as a set. A level of zero drops the part from the list. */
  public async setLevels(
    id: string,
    levels: readonly VanLevelInput[],
    viewer: VanViewer,
  ): Promise<VanDetailView> {
    if (levels.length > MAX_VAN_LEVELS) {
      throw new ApplicationFailureException(
        validationFailed({ levels: [`Set at most ${String(MAX_VAN_LEVELS)} parts per van.`] }),
      );
    }

    const wanted = new Map<string, string>();

    for (const input of levels) {
      const parsed = parseQuantity(input.level === "" ? "0" : input.level);

      if (parsed === null || parsed < 0) {
        throw new ApplicationFailureException(
          validationFailed({ levels: ["Enter each level as a number, or leave it empty."] }),
        );
      }

      if (parsed > 0) wanted.set(input.itemId, formatQuantity(parsed));
    }

    return this.database.transaction().execute(async (tx) => {
      await this.requireVan(tx, id);

      if (wanted.size > 0) {
        const known = await tx
          .withSchema(SCHEMA)
          .selectFrom("items")
          .select("id")
          .where("id", "in", [...wanted.keys()])
          .execute();

        if (known.length !== wanted.size) {
          throw new ApplicationFailureException(
            validationFailed({ levels: ["One of those parts is not in the catalogue."] }),
          );
        }
      }

      await tx
        .withSchema(SCHEMA)
        .deleteFrom("van_levels")
        .where("van_location_id", "=", id)
        .execute();

      if (wanted.size > 0) {
        await tx
          .withSchema(SCHEMA)
          .insertInto("van_levels")
          .values(
            [...wanted].map(([itemId, level]) => ({
              van_location_id: id,
              item_id: itemId,
              level,
            })),
          )
          .execute();
      }

      return this.detailOf(tx, id, viewer);
    });
  }

  /** Whether this person drives the van, for the checks other services make. */
  public async drives(database: Database, vanId: string, userId: string): Promise<boolean> {
    const row = await database
      .withSchema(SCHEMA)
      .selectFrom("van_assignments")
      .select("user_id")
      .where("van_location_id", "=", vanId)
      .where("user_id", "=", userId)
      .executeTakeFirst();

    return row !== undefined;
  }

  private async requireVan(database: Database, id: string): Promise<VanRow> {
    const row = await database
      .withSchema(SCHEMA)
      .selectFrom("locations")
      .select(["id", "code", "name", "is_active"])
      .where("id", "=", id)
      .where("kind", "=", "Van")
      .executeTakeFirst();

    if (row === undefined) {
      throw notFound("That van");
    }

    return row;
  }

  /** Somebody else's van is refused, so an id in the address bar is not a way to browse them. */
  private async requireAccess(database: Database, id: string, viewer: VanViewer): Promise<void> {
    await this.requireVan(database, id);

    if (!viewer.seesEveryVan && !(await this.drives(database, id, viewer.userId))) {
      throw new ApplicationFailureException(
        permissionDenied({ detail: "That van is not assigned to you." }),
      );
    }
  }

  private async nextCode(database: Database): Promise<string> {
    const rows = await database
      .withSchema(SCHEMA)
      .selectFrom("locations")
      .select("code")
      .where("kind", "=", "Van")
      .execute();
    const highest = rows.reduce((max, row) => {
      const match = /^VAN-(\d+)$/u.exec(row.code);
      return match === null ? max : Math.max(max, Number(match[1]));
    }, 0);

    return `VAN-${String(highest + 1)}`;
  }

  private async summaries(
    database: Database,
    viewer: VanViewer,
    onlyId?: string,
  ): Promise<readonly VanSummaryView[]> {
    let vans = database
      .withSchema(SCHEMA)
      .selectFrom("locations")
      .select(["id", "code", "name", "is_active"])
      .where("kind", "=", "Van")
      .orderBy("code");

    if (onlyId !== undefined) vans = vans.where("id", "=", onlyId);

    if (!viewer.seesEveryVan) {
      vans = vans.where(
        "id",
        "in",
        database
          .withSchema(SCHEMA)
          .selectFrom("van_assignments")
          .select("van_location_id")
          .where("user_id", "=", viewer.userId),
      );
    }

    const rows = await vans.execute();
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);

    const [drivers, held, levels, topUps] = await Promise.all([
      database
        .withSchema(SCHEMA)
        .selectFrom("van_assignments")
        .innerJoin("users", "users.id", "van_assignments.user_id")
        .select([
          "van_assignments.van_location_id as van_id",
          "users.id as user_id",
          "users.display_name as display_name",
        ])
        .where("van_assignments.van_location_id", "in", ids)
        .orderBy("users.display_name")
        .execute(),
      database
        .withSchema(SCHEMA)
        .selectFrom("stock_levels")
        .select(["location_id", "item_id", "quantity"])
        .where("location_id", "in", ids)
        .where("quantity", ">", "0")
        .execute(),
      database
        .withSchema(SCHEMA)
        .selectFrom("van_levels")
        .select(["van_location_id", "item_id", "level"])
        .where("van_location_id", "in", ids)
        .execute(),
      database
        .withSchema(SCHEMA)
        .selectFrom("transactions")
        .select(["to_location_id"])
        .select((builder) => builder.fn.max("occurred_at").as("last"))
        .where("kind", "=", "Transfer")
        .where("to_location_id", "in", ids)
        .groupBy("to_location_id")
        .execute(),
    ]);

    return rows.map((row) => {
      const holdings = new Map(
        held
          .filter((entry) => entry.location_id === row.id)
          .map((entry) => [entry.item_id, entry.quantity]),
      );
      const below = levels
        .filter((entry) => entry.van_location_id === row.id)
        .filter((entry) => {
          const have = quantityFromDatabase(holdings.get(entry.item_id) ?? "0");
          return have < quantityFromDatabase(entry.level);
        });
      const last = topUps.find((entry) => entry.to_location_id === row.id)?.last;

      return {
        id: row.id,
        code: row.code,
        name: row.name,
        isActive: row.is_active,
        drivers: drivers
          .filter((driver) => driver.van_id === row.id)
          .map((driver): VanDriverView => ({
            userId: driver.user_id,
            displayName: driver.display_name,
          })),
        partsCount: holdings.size,
        belowLevelCount: below.length,
        lastTopUpAt: last === undefined || last === null ? null : new Date(last).toISOString(),
      };
    });
  }

  private async detailOf(
    database: Database,
    id: string,
    viewer: VanViewer,
  ): Promise<VanDetailView> {
    const [summary] = await this.summaries(database, viewer, id);

    if (summary === undefined) {
      throw notFound("That van");
    }

    const [held, levels] = await Promise.all([
      database
        .withSchema(SCHEMA)
        .selectFrom("stock_levels")
        .select(["item_id", "quantity"])
        .where("location_id", "=", id)
        .where("quantity", ">", "0")
        .execute(),
      database
        .withSchema(SCHEMA)
        .selectFrom("van_levels")
        .select(["item_id", "level"])
        .where("van_location_id", "=", id)
        .execute(),
    ]);
    const itemIds = [
      ...new Set([...held.map((row) => row.item_id), ...levels.map((row) => row.item_id)]),
    ];
    const items =
      itemIds.length === 0
        ? []
        : await database
            .withSchema(SCHEMA)
            .selectFrom("items")
            .select(["id", "reference", "name", "unit"])
            .where("id", "in", itemIds)
            .execute();

    const lines: VanLineView[] = items
      .map((item) => {
        const quantity = quantityFromDatabase(
          held.find((row) => row.item_id === item.id)?.quantity ?? "0",
        );
        const levelText = levels.find((row) => row.item_id === item.id)?.level ?? null;
        const level = levelText === null ? null : quantityFromDatabase(levelText);
        const below = level !== null && quantity < level;

        return {
          itemId: item.id,
          itemReference: item.reference,
          itemName: item.name,
          unit: item.unit,
          quantity: formatQuantity(quantity),
          level: level === null ? null : formatQuantity(level),
          shortfall: formatQuantity(below ? subtract(level, quantity) : ZERO),
          belowLevel: below,
        };
      })
      /* What needs topping up comes first, then the rest by name. */
      .sort(
        (left, right) =>
          Number(right.belowLevel) - Number(left.belowLevel) ||
          left.itemName.localeCompare(right.itemName),
      );

    return { ...summary, lines };
  }
}

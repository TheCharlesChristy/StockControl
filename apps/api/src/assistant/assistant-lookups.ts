import type { Kysely } from "kysely";

import type { StockControlDatabase } from "@stockcontrol/platform-database";

import { sanitise } from "../ai/ai-support";

const SCHEMA = "stockcontrol" as const;

export interface ItemName {
  readonly reference: string;
  readonly name: string;
  readonly unit: string;
}

export interface RequestFacts {
  readonly reference: string;
  readonly quantity: string;
  readonly item: ItemName | undefined;
  readonly status: string;
}

export interface ReservationFacts {
  readonly item: ItemName | undefined;
  readonly jobLabel: string | undefined;
  readonly outstanding: string;
}

/**
 * The names behind the ids in a proposed change. A confirmation that reads
 * "move 6 of 3f2a… from 91b0… to c47e…" asks a person to approve something they
 * cannot check, so the card is written from these instead. They come from the
 * database, not from the model, so a model that mislabels an id still cannot
 * make the card describe a different change from the one that will run.
 */
export interface ChangeLookups {
  item(id: string): Promise<ItemName | undefined>;
  location(id: string): Promise<string | undefined>;
  job(id: string): Promise<string | undefined>;
  user(id: string): Promise<string | undefined>;
  request(id: string): Promise<RequestFacts | undefined>;
  reservation(id: string): Promise<ReservationFacts | undefined>;
  /** What is recorded for an item in a location now, or undefined when none is. */
  recorded(itemId: string, locationId: string): Promise<string | undefined>;
}

export const createChangeLookups = (database: Kysely<StockControlDatabase>): ChangeLookups => {
  // Resolved per call rather than at construction, so building the service
  // never touches the database.
  const schema = (): ReturnType<Kysely<StockControlDatabase>["withSchema"]> =>
    database.withSchema(SCHEMA);

  const item = async (id: string): Promise<ItemName | undefined> => {
    const row = await schema()
      .selectFrom("items")
      .select(["reference", "name", "unit"])
      .where("id", "=", id)
      .executeTakeFirst();
    return row === undefined
      ? undefined
      : { reference: row.reference, name: sanitise(row.name, 120), unit: sanitise(row.unit, 20) };
  };

  const job = async (id: string): Promise<string | undefined> => {
    const row = await schema()
      .selectFrom("jobs")
      .select(["number", "name"])
      .where("id", "=", id)
      .executeTakeFirst();
    return row === undefined ? undefined : `${row.number} ${sanitise(row.name, 80)}`;
  };

  return {
    item,
    job,
    location: async (id) => {
      const row = await schema()
        .selectFrom("locations")
        .select("name")
        .where("id", "=", id)
        .executeTakeFirst();
      return row === undefined ? undefined : sanitise(row.name, 80);
    },
    user: async (id) => {
      const row = await schema()
        .selectFrom("users")
        .select("display_name")
        .where("id", "=", id)
        .executeTakeFirst();
      return row === undefined ? undefined : sanitise(row.display_name, 80);
    },
    request: async (id) => {
      const row = await schema()
        .selectFrom("stock_requests")
        .select(["reference", "quantity", "item_id", "status"])
        .where("id", "=", id)
        .executeTakeFirst();
      return row === undefined
        ? undefined
        : {
            reference: row.reference,
            quantity: row.quantity,
            item: await item(row.item_id),
            status: row.status,
          };
    },
    reservation: async (id) => {
      const row = await schema()
        .selectFrom("reservations")
        .select(["item_id", "job_id", "quantity_reserved", "quantity_collected"])
        .where("id", "=", id)
        .executeTakeFirst();
      return row === undefined
        ? undefined
        : {
            item: await item(row.item_id),
            jobLabel: await job(row.job_id),
            outstanding: String(Number(row.quantity_reserved) - Number(row.quantity_collected)),
          };
    },
    recorded: async (itemId, locationId) => {
      const row = await schema()
        .selectFrom("stock_levels")
        .select("quantity")
        .where("item_id", "=", itemId)
        .where("location_id", "=", locationId)
        .executeTakeFirst();
      return row === undefined ? undefined : String(Number(row.quantity));
    },
  };
};

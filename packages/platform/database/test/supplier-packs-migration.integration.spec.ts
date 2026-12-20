import { randomUUID } from "node:crypto";

import { sql } from "kysely";
import { describe, expect, it } from "vitest";

import { loadMigratorDatabaseConfiguration } from "../src/configuration";
import { createMigratorDatabase } from "../src/connection";
import { supplierPacksMigrationDefinition } from "../src/migrations/0029-supplier-packs";
import { STOCKCONTROL_SCHEMA } from "../src/schema";

/*
 * What matters about 0029 is what it does to rows that already exist: a
 * supplier's one price per unit becomes one pack priced for the whole pack, and
 * an order line made before packs keeps its units but is pointed at that pack.
 * Run inside one transaction that never commits: roll the migration back to the
 * old shape, put legacy rows in, apply it again, and look.
 */
describe("0029 supplier packs migration — existing rows", () => {
  it("turns a unit price and pack size into one pack priced per pack, and links old order lines to it", async () => {
    const migrator = createMigratorDatabase(loadMigratorDatabaseConfiguration());
    const rollbackSentinel = new Error("intentional rollback — fixture only, never committed");

    try {
      await migrator.transaction().execute(async (tx) => {
        for (const statement of supplierPacksMigrationDefinition.downStatements) {
          await sql.raw(statement).execute(tx);
        }

        const tag = randomUUID().slice(0, 8);
        const userId = randomUUID();
        const supplierId = randomUUID();
        const itemId = randomUUID();
        const orderId = randomUUID();
        const lineId = randomUUID();

        await tx
          .withSchema(STOCKCONTROL_SCHEMA)
          .insertInto("users")
          .values({
            id: userId,
            username: `packs.${tag}`,
            display_name: "Packs fixture",
            email: null,
            role: "Office",
            password_hash: "not-a-real-hash",
          })
          .execute();
        await tx
          .withSchema(STOCKCONTROL_SCHEMA)
          .insertInto("items")
          .values({
            id: itemId,
            reference: `PK-${tag}`,
            name: "Pack fixture",
            unit: "ea",
            barcode: null,
            part_number: null,
            low_stock_threshold: null,
            unit_cost: null,
            last_paid_cost: null,
            last_paid_reference: null,
            last_paid_at: null,
          })
          .execute();
        await sql`insert into stockcontrol.suppliers (id, name) values (${supplierId}, ${`Packs ${tag}`})`.execute(
          tx,
        );
        await sql`
          insert into stockcontrol.supplier_items (supplier_id, item_id, pack_size, unit_price, supplier_reference)
          values (${supplierId}, ${itemId}, 12, 3.1000, 'SF-22')
        `.execute(tx);
        await sql`
          insert into stockcontrol.purchase_orders (id, reference, supplier_id, status, created_by_user_id)
          values (${orderId}, ${`PO-${tag}`}, ${supplierId}, 'Sent', ${userId})
        `.execute(tx);
        await sql`
          insert into stockcontrol.purchase_order_lines (id, order_id, item_id, quantity_ordered, unit_price)
          values (${lineId}, ${orderId}, ${itemId}, 24, 3.1000)
        `.execute(tx);

        for (const statement of supplierPacksMigrationDefinition.upStatements) {
          await sql.raw(statement).execute(tx);
        }

        const packs = await sql<{
          id: string;
          name: string | null;
          pack_size: string;
          pack_price: string;
          supplier_reference: string;
        }>`select id, name, pack_size, pack_price, supplier_reference
           from stockcontrol.supplier_item_packs where supplier_id = ${supplierId}`.execute(tx);

        expect(packs.rows).toHaveLength(1);
        expect(packs.rows[0]).toMatchObject({
          name: null,
          pack_size: "12.000",
          pack_price: "37.2000",
          supplier_reference: "SF-22",
        });

        const lines = await sql<{
          quantity_ordered: string;
          unit_price: string;
          pack_id: string | null;
          pack_size: string | null;
        }>`select quantity_ordered, unit_price, pack_id, pack_size
           from stockcontrol.purchase_order_lines where id = ${lineId}`.execute(tx);

        /* Still in units, at the old per-unit price, so nothing already ordered or received changes. */
        expect(lines.rows[0]).toEqual({
          quantity_ordered: "24.000",
          unit_price: "3.1000",
          pack_id: packs.rows[0]?.id,
          pack_size: null,
        });

        throw rollbackSentinel;
      });
    } catch (error) {
      if (error !== rollbackSentinel) throw error;
    } finally {
      await migrator.destroy();
    }
  });
});

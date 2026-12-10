import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * A supplier can sell one part in several packs (a single, a bag of 10, a box
 * of 100), each at its own price and with its own code. `supplier_item_packs`
 * replaces `supplier_items`, which could hold only one pack per supplier and
 * part, so there is no longer a separate "supplier sells this part" row: a
 * part is offered by a supplier exactly when it has at least one pack.
 *
 * The price is for the whole pack, before VAT, as the supplier's list prints
 * it. "Each" is worked out when it is shown, never stored, so it cannot drift.
 * A pack with no name is "Pack of 10", or "Single" when it holds one.
 *
 * An order line keeps copies of the pack's name, size and price taken when the
 * line was made (the same reason a line already copied its price): changing a
 * supplier's list later never rewrites an order. `quantity_ordered` stays in
 * the part's own unit and `unit_price` stays a price per unit, so the stock
 * ledger, receiving and last-paid cost are untouched; the packs ordered is the
 * quantity divided by the pack size. Lines made before this migration have no
 * pack copies and carry on in units, but are linked to the pack they were
 * migrated to so a later invoice price can still update the right one.
 *
 * A part can now be on an order more than once, once for each pack size.
 */
export const supplierPacksMigrationDefinition = Object.freeze({
  name: "0029_supplier_packs",
  version: 29,
  upStatements: Object.freeze([
    `
      create table stockcontrol.supplier_item_packs (
        id uuid primary key,
        supplier_id uuid not null references stockcontrol.suppliers (id) on delete restrict,
        item_id uuid not null references stockcontrol.items (id) on delete restrict,
        name varchar(40),
        pack_size numeric(18, 3) not null check (pack_size > 0),
        pack_price numeric(12, 4) check (pack_price is null or pack_price >= 0),
        supplier_reference text,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      )
    `,
    `
      create unique index supplier_item_packs_size_key
        on stockcontrol.supplier_item_packs (supplier_id, item_id, pack_size)
    `,
    "create index supplier_item_packs_item_id_idx on stockcontrol.supplier_item_packs (item_id)",
    `
      insert into stockcontrol.supplier_item_packs
        (id, supplier_id, item_id, name, pack_size, pack_price, supplier_reference)
      select
        gen_random_uuid(),
        supplier_id,
        item_id,
        null,
        pack_size,
        case when unit_price is null then null else round(unit_price * pack_size, 4) end,
        supplier_reference
      from stockcontrol.supplier_items
    `,
    `
      alter table stockcontrol.purchase_order_lines
        add column pack_id uuid references stockcontrol.supplier_item_packs (id) on delete set null,
        add column pack_name varchar(40),
        add column pack_size numeric(18, 3) check (pack_size is null or pack_size > 0),
        add column pack_price numeric(12, 4) check (pack_price is null or pack_price >= 0)
    `,
    `
      update stockcontrol.purchase_order_lines line
      set pack_id = pack.id
      from stockcontrol.purchase_orders purchase_order, stockcontrol.supplier_item_packs pack
      where purchase_order.id = line.order_id
        and pack.supplier_id = purchase_order.supplier_id
        and pack.item_id = line.item_id
    `,
    "create index purchase_order_lines_pack_id_idx on stockcontrol.purchase_order_lines (pack_id)",
    "alter table stockcontrol.purchase_order_lines drop constraint purchase_order_lines_order_id_item_id_key",
    `
      create unique index purchase_order_lines_order_item_pack_key
        on stockcontrol.purchase_order_lines (order_id, item_id, coalesce(pack_size, 0))
    `,
    "drop table stockcontrol.supplier_items",
  ]),
  /*
   * Rolling back keeps each part's smallest pack. It fails, rather than
   * losing data, if an order already has two lines for one part.
   */
  downStatements: Object.freeze([
    `
      create table stockcontrol.supplier_items (
        supplier_id uuid not null references stockcontrol.suppliers (id) on delete restrict,
        item_id uuid not null references stockcontrol.items (id) on delete restrict,
        pack_size numeric(18, 3) not null default 1 check (pack_size > 0),
        unit_price numeric(12, 4) check (unit_price is null or unit_price >= 0),
        supplier_reference text,
        primary key (supplier_id, item_id)
      )
    `,
    "create index supplier_items_item_id_idx on stockcontrol.supplier_items (item_id)",
    `
      insert into stockcontrol.supplier_items (supplier_id, item_id, pack_size, unit_price, supplier_reference)
      select distinct on (supplier_id, item_id)
        supplier_id,
        item_id,
        pack_size,
        case when pack_price is null then null else round(pack_price / pack_size, 4) end,
        supplier_reference
      from stockcontrol.supplier_item_packs
      order by supplier_id, item_id, pack_size
    `,
    "drop index stockcontrol.purchase_order_lines_order_item_pack_key",
    "alter table stockcontrol.purchase_order_lines add constraint purchase_order_lines_order_id_item_id_key unique (order_id, item_id)",
    "drop index stockcontrol.purchase_order_lines_pack_id_idx",
    `
      alter table stockcontrol.purchase_order_lines
        drop column pack_price,
        drop column pack_size,
        drop column pack_name,
        drop column pack_id
    `,
    "drop table stockcontrol.supplier_item_packs",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const { migration: supplierPacksMigration, descriptor: supplierPacksMigrationIntegrity } =
  createChecksummedMigration(supplierPacksMigrationDefinition);

import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * Who stock is bought from, and what has been ordered. A supplier's contact
 * details are a business's, not a member of staff's, so they sit outside the
 * subject access export; an order names the person who raised it, so that does
 * not.
 *
 * The app never sends an order. It produces a CSV or a printable page and the
 * office sends it from its own email, which keeps an email processor off the
 * legal pages. `sent_at` therefore records that somebody said they sent it.
 *
 * `supplier_items` is what a supplier is known to sell: the pack it comes in
 * (an order is rounded up to whole packs) and a typical price. A line on an
 * order carries its own price, copied when the line is made, so changing a
 * supplier's typical price does not rewrite an order already placed.
 */
export const purchasingMigrationDefinition = Object.freeze({
  name: "0022_purchasing",
  version: 22,
  upStatements: Object.freeze([
    `
      create table stockcontrol.suppliers (
        id uuid primary key,
        name text not null,
        contact_name text,
        email text,
        phone text,
        notes text,
        is_active boolean not null default true,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      )
    `,
    "create unique index suppliers_name_key on stockcontrol.suppliers (lower(name))",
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
      create table stockcontrol.purchase_orders (
        id uuid primary key,
        reference varchar(20) not null unique,
        supplier_id uuid not null references stockcontrol.suppliers (id) on delete restrict,
        status varchar(20) not null check (
          status in ('Draft', 'Sent', 'PartReceived', 'Received', 'Cancelled')
        ),
        expected_on date,
        note text,
        created_by_user_id uuid not null references stockcontrol.users (id) on delete restrict,
        created_at timestamptz not null default now(),
        sent_at timestamptz,
        updated_at timestamptz not null default now()
      )
    `,
    "create index purchase_orders_supplier_id_idx on stockcontrol.purchase_orders (supplier_id)",
    "create index purchase_orders_created_by_idx on stockcontrol.purchase_orders (created_by_user_id)",
    `
      create table stockcontrol.purchase_order_lines (
        id uuid primary key,
        order_id uuid not null references stockcontrol.purchase_orders (id) on delete restrict,
        item_id uuid not null references stockcontrol.items (id) on delete restrict,
        quantity_ordered numeric(18, 3) not null check (quantity_ordered > 0),
        quantity_received numeric(18, 3) not null default 0 check (quantity_received >= 0),
        unit_price numeric(12, 4) check (unit_price is null or unit_price >= 0),
        unique (order_id, item_id)
      )
    `,
    "create index purchase_order_lines_item_id_idx on stockcontrol.purchase_order_lines (item_id)",
  ]),
  downStatements: Object.freeze([
    "drop table stockcontrol.purchase_order_lines",
    "drop table stockcontrol.purchase_orders",
    "drop table stockcontrol.supplier_items",
    "drop table stockcontrol.suppliers",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const { migration: purchasingMigration, descriptor: purchasingMigrationIntegrity } =
  createChecksummedMigration(purchasingMigrationDefinition);

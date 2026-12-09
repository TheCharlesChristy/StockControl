import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * A supplier's invoice, kept against the purchase order it was raised for. The
 * app records and checks it. It never pays it, never books stock from it and
 * never rewrites a cost, so nothing here touches the ledger: the three-way
 * match (ordered, received, invoiced) is worked out when it is looked at.
 *
 * The invoice number, dates and totals are all nullable because a file is kept
 * the moment it is uploaded, before anybody (or "Read this invoice") has said
 * what is on it. `supplier_id` repeats the order's supplier so the rule that
 * one supplier cannot send the same number twice is a plain unique index.
 * Voiding an invoice frees its number, which is how a wrongly keyed one is
 * put right.
 *
 * The file itself lives in private object storage; the row holds the digest
 * it is checked against when it is read back. Both tables are business
 * records, kept as long as the order they belong to. The three people named
 * (uploader, reader, checker) are in the subject access export.
 */
export const supplierInvoicesMigrationDefinition = Object.freeze({
  name: "0027_supplier_invoices",
  version: 27,
  upStatements: Object.freeze([
    `
      create table stockcontrol.supplier_invoices (
        id uuid primary key,
        order_id uuid not null references stockcontrol.purchase_orders (id) on delete restrict,
        supplier_id uuid not null references stockcontrol.suppliers (id) on delete restrict,
        invoice_number varchar(80),
        invoice_date date,
        due_on date,
        net_total numeric(12, 4) check (net_total is null or net_total >= 0),
        vat_total numeric(12, 4) check (vat_total is null or vat_total >= 0),
        gross_total numeric(12, 4) check (gross_total is null or gross_total >= 0),
        payment_status varchar(12) not null default 'Unpaid' check (
          payment_status in ('Unpaid', 'PartPaid', 'Paid', 'Disputed', 'Void')
        ),
        paid_amount numeric(12, 4) check (paid_amount is null or paid_amount >= 0),
        paid_on date,
        note text,
        object_key text not null unique,
        original_file_name varchar(240) not null,
        media_type varchar(20) not null check (
          media_type in ('image/jpeg', 'image/png', 'application/pdf')
        ),
        byte_length bigint not null check (byte_length > 0),
        sha256 char(64) not null check (sha256 ~ '^[0-9a-f]{64}$'),
        uploaded_by_user_id uuid not null references stockcontrol.users (id) on delete restrict,
        uploaded_at timestamptz not null default now(),
        read_by_user_id uuid references stockcontrol.users (id) on delete restrict,
        read_at timestamptz,
        checked_by_user_id uuid references stockcontrol.users (id) on delete restrict,
        checked_at timestamptz,
        updated_at timestamptz not null default now(),
        constraint supplier_invoices_note_length check (note is null or char_length(note) <= 1000),
        constraint supplier_invoices_checked_together check (
          (checked_by_user_id is null) = (checked_at is null)
        ),
        constraint supplier_invoices_read_together check (
          (read_by_user_id is null) = (read_at is null)
        )
      )
    `,
    "create unique index supplier_invoices_number_key on stockcontrol.supplier_invoices (supplier_id, lower(invoice_number)) where invoice_number is not null and payment_status <> 'Void'",
    "create index supplier_invoices_order_id_idx on stockcontrol.supplier_invoices (order_id)",
    "create index supplier_invoices_status_idx on stockcontrol.supplier_invoices (payment_status, due_on)",
    "create index supplier_invoices_uploaded_by_idx on stockcontrol.supplier_invoices (uploaded_by_user_id)",
    "create index supplier_invoices_read_by_idx on stockcontrol.supplier_invoices (read_by_user_id) where read_by_user_id is not null",
    "create index supplier_invoices_checked_by_idx on stockcontrol.supplier_invoices (checked_by_user_id) where checked_by_user_id is not null",
    `
      create table stockcontrol.supplier_invoice_lines (
        id uuid primary key,
        invoice_id uuid not null references stockcontrol.supplier_invoices (id) on delete restrict,
        position integer not null check (position > 0),
        description text not null check (char_length(description) between 1 and 300),
        supplier_reference varchar(80),
        quantity numeric(18, 3) check (quantity is null or quantity >= 0),
        unit_price numeric(12, 4) check (unit_price is null or unit_price >= 0),
        line_total numeric(12, 4) check (line_total is null or line_total >= 0),
        order_line_id uuid references stockcontrol.purchase_order_lines (id) on delete restrict,
        unique (invoice_id, position)
      )
    `,
    "create index supplier_invoice_lines_order_line_idx on stockcontrol.supplier_invoice_lines (order_line_id) where order_line_id is not null",
  ]),
  /* Rolling back past real use loses the invoices; the files stay in storage, unreferenced. */
  downStatements: Object.freeze([
    "drop table stockcontrol.supplier_invoice_lines",
    "drop table stockcontrol.supplier_invoices",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const {
  migration: supplierInvoicesMigration,
  descriptor: supplierInvoicesMigrationIntegrity,
} = createChecksummedMigration(supplierInvoicesMigrationDefinition);

import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * An invoice can now be typed in with no document behind it, for the supplier
 * who only phoned the figures or the photograph that will not upload. The five
 * columns that describe the stored file become nullable, but only together: a
 * row either has a whole, digest-checked file or none at all, never half of
 * one, so reading a file back can still trust every field it finds.
 *
 * A document may be attached later, which fills all five in one statement.
 */
export const invoiceWithoutFileMigrationDefinition = Object.freeze({
  name: "0031_invoice_without_file",
  version: 31,
  upStatements: Object.freeze([
    "alter table stockcontrol.supplier_invoices alter column object_key drop not null",
    "alter table stockcontrol.supplier_invoices alter column original_file_name drop not null",
    "alter table stockcontrol.supplier_invoices alter column media_type drop not null",
    "alter table stockcontrol.supplier_invoices alter column byte_length drop not null",
    "alter table stockcontrol.supplier_invoices alter column sha256 drop not null",
    `
      alter table stockcontrol.supplier_invoices add constraint supplier_invoices_file_together check (
        (object_key is null) = (original_file_name is null)
        and (object_key is null) = (media_type is null)
        and (object_key is null) = (byte_length is null)
        and (object_key is null) = (sha256 is null)
      )
    `,
  ]),
  downStatements: Object.freeze([
    "alter table stockcontrol.supplier_invoices drop constraint supplier_invoices_file_together",
    "alter table stockcontrol.supplier_invoices alter column sha256 set not null",
    "alter table stockcontrol.supplier_invoices alter column byte_length set not null",
    "alter table stockcontrol.supplier_invoices alter column media_type set not null",
    "alter table stockcontrol.supplier_invoices alter column original_file_name set not null",
    "alter table stockcontrol.supplier_invoices alter column object_key set not null",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const {
  migration: invoiceWithoutFileMigration,
  descriptor: invoiceWithoutFileMigrationIntegrity,
} = createChecksummedMigration(invoiceWithoutFileMigrationDefinition);

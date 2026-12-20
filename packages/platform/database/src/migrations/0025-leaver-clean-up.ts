import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * Two columns so the retention job can tell when somebody left and whether it
 * has already made them anonymous. `updated_at` cannot say when: it moves
 * every time an Admin edits the account, and six years counted from the last
 * edit is not six years from leaving.
 *
 * An account that is already deactivated loses its email address here, because
 * deactivating now removes it and the two should not disagree about people who
 * left before this change. Their profile photographs are objects in storage,
 * which SQL cannot reach; an Admin removes those from the person's page.
 */
export const leaverCleanUpMigrationDefinition = Object.freeze({
  name: "0025_leaver_clean_up",
  version: 25,
  upStatements: Object.freeze([
    "alter table stockcontrol.users add column deactivated_at timestamptz",
    "alter table stockcontrol.users add column anonymised_at timestamptz",
    "update stockcontrol.users set deactivated_at = updated_at, email = null where is_active = false",
  ]),
  /* The email addresses removed above are not recoverable, and that is the point. */
  downStatements: Object.freeze([
    "alter table stockcontrol.users drop column anonymised_at",
    "alter table stockcontrol.users drop column deactivated_at",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const { migration: leaverCleanUpMigration, descriptor: leaverCleanUpMigrationIntegrity } =
  createChecksummedMigration(leaverCleanUpMigrationDefinition);

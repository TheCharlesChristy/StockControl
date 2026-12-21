import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

/*
 * What the Costs page has already learned from Railway, kept so a restart does
 * not forget it. Railway only lets a client read two days of usage at a time,
 * one request after another, so a process that starts empty needs about twenty
 * round trips before the page can draw. A finished day never changes, so each
 * is stored once under `day:YYYY-MM-DD`, and the last finished page is stored
 * under `view` so the next visit after a deploy can show it at once while a
 * fresh read happens behind it.
 *
 * Nothing here is about a person, and every row can be rebuilt from Railway,
 * so there is no retention rule: the service replaces `view` each time and
 * deletes days that fall out of the 31-day window.
 */
export const railwayUsageCacheMigrationDefinition = Object.freeze({
  name: "0033_railway_usage_cache",
  version: 33,
  upStatements: Object.freeze([
    `
      create table stockcontrol.railway_usage_cache (
        key varchar(40) primary key,
        payload jsonb not null,
        stored_at timestamptz not null default now()
      )
    `,
  ]),
  downStatements: Object.freeze(["drop table stockcontrol.railway_usage_cache"]),
}) satisfies CanonicalMigrationDefinition;

export const {
  migration: railwayUsageCacheMigration,
  descriptor: railwayUsageCacheMigrationIntegrity,
} = createChecksummedMigration(railwayUsageCacheMigrationDefinition);

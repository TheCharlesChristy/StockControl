import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";

import { idempotencyConflict, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely } from "kysely";

import type { StockTransaction } from "./stock-store";

const SCHEMA = "stockcontrol" as const;

/** A phone that has been offline for longer than this should tell the office instead. */
export const OFFLINE_MAX_AGE_DAYS = 30;
/** Phone clocks drift; a few minutes ahead is forgiven, a day ahead is not believed. */
const CLOCK_SKEW_MS = 5 * 60 * 1_000;

/** What a phone adds to a command it queued without signal. */
export interface OfflineIntent {
  readonly clientCommandId: string;
  readonly performedAt: Date | null;
  /** Everything that decides what the command does, in a fixed order, so a changed retry is noticed. */
  readonly fingerprintSource: readonly unknown[];
}

/*
 * The ledger's own `occurred_at` stays the moment the server accepted the
 * line. When a phone sent it late, the moment the person really did it rides
 * along in this context so `applyEffect` can record it beside, not instead of,
 * that. A context rather than a parameter because a booking runs through five
 * layers of stock operations and none of them has any business knowing.
 */
const performedOffline = new AsyncLocalStorage<{ readonly at: Date }>();

export function currentPerformedOfflineAt(): Date | null {
  return performedOffline.getStore()?.at ?? null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * Reads the two optional fields a queued command carries. Both or neither: a
 * time with no id could never be retried safely, and an id alone is an
 * ordinary online retry.
 */
export function parseOfflineIntent(
  body: Readonly<Record<string, unknown>>,
  fingerprintSource: readonly unknown[],
  now: Date = new Date(),
): OfflineIntent | undefined {
  const id = body["clientCommandId"];
  const at = body["performedAt"];

  if (id === undefined && at === undefined) return undefined;

  if (typeof id !== "string" || !UUID.test(id)) {
    throw new ApplicationFailureException(
      validationFailed({ clientCommandId: ["This request could not be recognised as a retry."] }),
    );
  }

  let performedAt: Date | null = null;

  if (at !== undefined) {
    const parsed = typeof at === "string" ? new Date(at) : new Date(Number.NaN);

    if (Number.isNaN(parsed.getTime())) {
      throw new ApplicationFailureException(
        validationFailed({ performedAt: ["The time this was done could not be read."] }),
      );
    }
    if (parsed.getTime() < now.getTime() - OFFLINE_MAX_AGE_DAYS * 86_400_000) {
      throw new ApplicationFailureException(
        validationFailed({
          performedAt: [
            `This was done more than ${String(OFFLINE_MAX_AGE_DAYS)} days ago. Tell the office instead.`,
          ],
        }),
      );
    }

    performedAt = parsed.getTime() > now.getTime() + CLOCK_SKEW_MS ? now : parsed;
  }

  return { clientCommandId: id.toLowerCase(), performedAt, fingerprintSource };
}

const fingerprintOf = (kind: string, intent: OfflineIntent): string =>
  createHash("sha256")
    .update(JSON.stringify([kind, ...intent.fingerprintSource]))
    .digest("hex");

/**
 * Runs `execute` once however many times the same command arrives.
 *
 * The receipt is written in the same transaction as what it vouches for, so
 * there is no moment where the stock has moved and the receipt has not, which
 * is the gap a lost reply would otherwise fall into. The advisory lock makes
 * two copies of one command that arrive together take turns, so the second one
 * finds the first one's receipt instead of both passing the "no receipt yet"
 * check and moving the stock twice.
 *
 * Without an intent this is just a transaction: an ordinary online press has
 * no copy to guard against.
 */
export async function runOnce<Result extends object>(
  database: Kysely<StockControlDatabase>,
  intent: OfflineIntent | undefined,
  actorUserId: string,
  kind: string,
  execute: (tx: StockTransaction) => Promise<Result>,
): Promise<Result> {
  if (intent === undefined) {
    return database.transaction().execute(execute);
  }

  return database.transaction().execute(async (tx) => {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`${actorUserId}:${intent.clientCommandId}`}, 0))`.execute(
      tx,
    );

    const fingerprint = fingerprintOf(kind, intent);
    const earlier = await tx
      .withSchema(SCHEMA)
      .selectFrom("command_receipts")
      .select(["request_fingerprint", "result"])
      .where("actor_user_id", "=", actorUserId)
      .where("client_command_id", "=", intent.clientCommandId)
      .executeTakeFirst();

    if (earlier !== undefined) {
      if (earlier.request_fingerprint !== fingerprint) {
        throw new ApplicationFailureException(
          idempotencyConflict({
            code: "offline.command_changed",
            detail: "That request was already sent with different details. Start it again.",
          }),
        );
      }

      return earlier.result as Result;
    }

    const result =
      intent.performedAt === null
        ? await execute(tx)
        : await performedOffline.run({ at: intent.performedAt }, () => execute(tx));

    await tx
      .withSchema(SCHEMA)
      .insertInto("command_receipts")
      .values({
        id: randomUUID(),
        actor_user_id: actorUserId,
        kind,
        client_command_id: intent.clientCommandId,
        request_fingerprint: fingerprint,
        performed_at: intent.performedAt,
        result: JSON.stringify(result),
      })
      .execute();

    return result;
  });
}

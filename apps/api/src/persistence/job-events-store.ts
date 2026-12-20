import { randomUUID } from "node:crypto";

import type { STOCKCONTROL_SCHEMA } from "@stockcontrol/platform-database";

import type { StockTransaction } from "./stock-store";

const SCHEMA: typeof STOCKCONTROL_SCHEMA = "stockcontrol";

/**
 * The job's current finish: the newest one that has not been sent back or
 * reopened. Callers hold the job's row lock, which is what makes "at most one
 * current finish" true; no index can say it because the answer depends on
 * another table.
 */
export async function currentFinish(
  tx: StockTransaction,
  jobId: string,
): Promise<{ readonly id: string; readonly finishedByUserId: string } | undefined> {
  const row = await tx
    .withSchema(SCHEMA)
    .selectFrom("job_finishes")
    .select(["id", "finished_by_user_id"])
    .where("job_id", "=", jobId)
    .where((builder) =>
      builder.not(
        builder.exists(
          builder
            .selectFrom("job_events")
            .select("job_events.id")
            .whereRef("job_events.finish_id", "=", "job_finishes.id")
            .where("job_events.kind", "in", ["SentBack", "Reopened"]),
        ),
      ),
    )
    .orderBy("finished_at", "desc")
    .limit(1)
    .executeTakeFirst();

  return row === undefined ? undefined : { id: row.id, finishedByUserId: row.finished_by_user_id };
}

export async function recordJobEvent(
  tx: StockTransaction,
  event: {
    readonly jobId: string;
    readonly finishId: string | null;
    readonly kind: "SignedOff" | "SentBack" | "Reopened";
    readonly byUserId: string;
    readonly note: string | null;
  },
): Promise<void> {
  await tx
    .withSchema(SCHEMA)
    .insertInto("job_events")
    .values({
      id: randomUUID(),
      job_id: event.jobId,
      finish_id: event.finishId,
      kind: event.kind,
      by_user_id: event.byUserId,
      note: event.note,
    })
    .execute();
}

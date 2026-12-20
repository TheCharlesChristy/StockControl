import { randomUUID } from "node:crypto";

import { normaliseUsername } from "@stockcontrol/contracts";
import type { StructuredLogger } from "@stockcontrol/platform";
import type {
  AuditAction,
  SecurityEventKind,
  STOCKCONTROL_SCHEMA,
  StockControlDatabase,
} from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";

import { signInFlags, type PriorSignIn } from "./sign-in-flags";

const SCHEMA: typeof STOCKCONTROL_SCHEMA = "stockcontrol";
const HISTORY_DAYS = 90;
const HISTORY_ROWS = 50;
const MILLISECONDS_PER_DAY = 86_400_000;
/* Longer than any real address (an IPv6 with a zone is 45); a hostile header is cut, not stored. */
const IP_COLUMN_LENGTH = 45;

export interface SignInRecord {
  readonly kind: SecurityEventKind;
  /** Known for a successful sign-in; looked up from `username` for a failed one. */
  readonly userId?: string;
  readonly username?: string;
  readonly ipAddress: string;
  readonly deviceLabel: string;
}

export interface AuditRecord {
  readonly actorUserId: string;
  readonly area: string;
  readonly action: AuditAction;
  readonly summary: string;
  readonly recordId: string | null;
  readonly deviceLabel: string;
}

/**
 * Writes the two records. It never throws: a request that did its work must not
 * fail because the note about it could not be written, and the cost of that is
 * a gap in the record, which is logged by name so somebody can see there was one.
 */
export class ActivityRecorder {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly logger: StructuredLogger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  public async recordSecurityEvent(record: SignInRecord): Promise<void> {
    try {
      const at = this.now();
      const userId = record.userId ?? (await this.userIdFor(record.username));
      const ipAddress = record.ipAddress.slice(0, IP_COLUMN_LENGTH);
      const flags =
        record.kind === "SignInSucceeded" && userId !== null
          ? signInFlags(await this.priorSignIns(userId, at), {
              deviceLabel: record.deviceLabel,
              ipAddress,
              at,
            })
          : { newBrowser: false, newNetwork: false, unusualHour: false };

      await this.database
        .withSchema(SCHEMA)
        .insertInto("security_events")
        .values({
          id: randomUUID(),
          occurred_at: at,
          kind: record.kind,
          user_id: userId,
          ip_address: ipAddress,
          device_label: record.deviceLabel,
          new_browser: flags.newBrowser,
          new_network: flags.newNetwork,
          unusual_hour: flags.unusualHour,
        })
        .execute();
    } catch (error: unknown) {
      this.logFailure("activity.security_event_failed", error);
    }
  }

  public async recordAudit(record: AuditRecord): Promise<void> {
    try {
      await this.database
        .withSchema(SCHEMA)
        .insertInto("audit_events")
        .values({
          id: randomUUID(),
          occurred_at: this.now(),
          actor_user_id: record.actorUserId,
          area: record.area.slice(0, 30),
          action: record.action,
          summary: record.summary.slice(0, 200),
          record_id: record.recordId,
          device_label: record.deviceLabel,
        })
        .execute();
    } catch (error: unknown) {
      this.logFailure("activity.audit_event_failed", error);
    }
  }

  /** Null for a name that matches no account: what was typed is never kept. */
  private async userIdFor(username: string | undefined): Promise<string | null> {
    if (username === undefined) return null;

    const row = await this.database
      .withSchema(SCHEMA)
      .selectFrom("users")
      .select("id")
      .where("username", "=", normaliseUsername(username))
      .executeTakeFirst();

    return row?.id ?? null;
  }

  private async priorSignIns(userId: string, at: Date): Promise<readonly PriorSignIn[]> {
    const rows = await this.database
      .withSchema(SCHEMA)
      .selectFrom("security_events")
      .select(["occurred_at", "device_label", "ip_address"])
      .where("user_id", "=", userId)
      .where("kind", "=", "SignInSucceeded")
      .where("occurred_at", ">=", new Date(at.getTime() - HISTORY_DAYS * MILLISECONDS_PER_DAY))
      .orderBy("occurred_at", "desc")
      .limit(HISTORY_ROWS)
      .execute();

    return rows.map((row) => ({
      occurredAt: row.occurred_at,
      deviceLabel: row.device_label,
      ipAddress: row.ip_address,
    }));
  }

  /* The name only: a driver error's message can carry the connection string. */
  private logFailure(event: string, error: unknown): void {
    this.logger.warn({ event, error: error instanceof Error ? error.name : "UnknownError" });
  }
}

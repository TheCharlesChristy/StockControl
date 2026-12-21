import type {
  AlertKind,
  AlertListResponse,
  AlertPreferencesResponse,
  AlertPreferenceView,
  UserRole,
} from "@stockcontrol/contracts";
import { alertKinds, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";

const SCHEMA = "stockcontrol" as const;
const PAGE = 30;

interface KindInfo {
  readonly label: string;
  readonly description: string;
  readonly roles: readonly UserRole[];
}

/*
 * Engineers are told what happens to their own requests and nothing else: the
 * rest is the office's to act on, and an engineer cannot reach those screens.
 */
const KINDS: Readonly<Record<AlertKind, KindInfo>> = {
  NewRequest: {
    label: "A new request is waiting",
    description: "When an engineer asks for stock and it needs approving.",
    roles: ["Office", "Admin", "Maintainer"],
  },
  LowStock: {
    label: "A part is running low",
    description: "When what is available drops below the level you set for that part.",
    roles: ["Office", "Admin", "Maintainer"],
  },
  VanBelowLevel: {
    label: "A van is below its usual level",
    description: "When a van holds less of a part than it should.",
    roles: ["Office", "Admin", "Maintainer"],
  },
  JobFinished: {
    label: "A job is ready to sign off",
    description: "When an engineer finishes a job and it is waiting for you.",
    roles: ["Office", "Admin", "Maintainer"],
  },
  StocktakeReady: {
    label: "A stock count is ready to review",
    description: "When a count of a store or van has been finished and is waiting for you.",
    roles: ["Office", "Admin", "Maintainer"],
  },
  JobSentBack: {
    label: "My finished job is sent back",
    description: "When the office says a job you finished needs another look.",
    roles: ["Engineer", "Office", "Admin", "Maintainer"],
  },
  JobReopened: {
    label: "A job I worked on is reopened",
    description: "When the office reopens a closed job you were assigned to or finished.",
    roles: ["Engineer", "Office", "Admin", "Maintainer"],
  },
  RequestDecided: {
    label: "My request is decided",
    description: "When the office approves or turns down something you asked for.",
    roles: ["Engineer", "Office", "Admin", "Maintainer"],
  },
};

export class AlertsService {
  public constructor(private readonly database: Kysely<StockControlDatabase>) {}

  public async list(userId: string): Promise<AlertListResponse> {
    const [rows, unread] = await Promise.all([
      this.database
        .withSchema(SCHEMA)
        .selectFrom("alerts")
        .select(["id", "kind", "title", "body", "link", "created_at", "read_at"])
        .where("user_id", "=", userId)
        .orderBy("created_at", "desc")
        .orderBy("id")
        .limit(PAGE)
        .execute(),
      this.database
        .withSchema(SCHEMA)
        .selectFrom("alerts")
        .select((builder) => builder.fn.countAll<string>().as("count"))
        .where("user_id", "=", userId)
        .where("read_at", "is", null)
        .executeTakeFirst(),
    ]);

    return {
      unreadCount: Number(unread?.count ?? 0),
      alerts: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        title: row.title,
        body: row.body,
        link: row.link,
        createdAt: row.created_at.toISOString(),
        readAt: row.read_at?.toISOString() ?? null,
      })),
    };
  }

  /** Only ever the caller's own alerts, so a guessed id changes nothing. */
  public async markRead(userId: string, ids: readonly string[] | undefined): Promise<void> {
    let update = this.database
      .withSchema(SCHEMA)
      .updateTable("alerts")
      .set({ read_at: new Date() })
      .where("user_id", "=", userId)
      .where("read_at", "is", null);

    if (ids !== undefined) {
      if (ids.length === 0) return;
      update = update.where("id", "in", ids);
    }

    await update.execute();
  }

  public async preferences(userId: string, role: UserRole): Promise<AlertPreferencesResponse> {
    const rows = await this.database
      .withSchema(SCHEMA)
      .selectFrom("alert_preferences")
      .select(["kind", "enabled"])
      .where("user_id", "=", userId)
      .execute();
    const chosen = new Map(rows.map((row) => [row.kind, row.enabled]));

    return {
      preferences: alertKinds
        .filter((kind) => KINDS[kind].roles.includes(role))
        .map((kind): AlertPreferenceView => ({
          kind,
          label: KINDS[kind].label,
          description: KINDS[kind].description,
          enabled: chosen.get(kind) ?? true,
        })),
    };
  }

  public async setPreferences(
    userId: string,
    role: UserRole,
    changes: readonly { readonly kind: AlertKind; readonly enabled: boolean }[],
  ): Promise<AlertPreferencesResponse> {
    for (const change of changes) {
      if (!KINDS[change.kind].roles.includes(role)) {
        throw new ApplicationFailureException(
          validationFailed({ preferences: ["That alert is not one you receive."] }),
        );
      }
    }

    for (const change of changes) {
      await this.database
        .withSchema(SCHEMA)
        .insertInto("alert_preferences")
        .values({ user_id: userId, kind: change.kind, enabled: change.enabled })
        .onConflict((conflict) =>
          conflict.columns(["user_id", "kind"]).doUpdateSet({ enabled: change.enabled }),
        )
        .execute();
    }

    return this.preferences(userId, role);
  }
}

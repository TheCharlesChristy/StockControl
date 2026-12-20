import { randomUUID } from "node:crypto";

import type { StockRequestListResponse, StockRequestView } from "@stockcontrol/contracts";
import { MAX_BASKET_LINES, resourceUnavailable, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely, type Transaction } from "kysely";
import type { StockTransaction } from "../persistence/stock-store";

import type { StockService } from "../inventory/stock.service";
import { listStockRequests, type StockRequestQuery } from "../persistence/read-models";
import { raiseAlert, officeUserIds } from "../persistence/alerts-store";
import {
  formatQuantityCompact,
  parseQuantity,
  quantityFromDatabase,
  type Quantity,
} from "../stock/quantity";

const SCHEMA = "stockcontrol" as const;

const requestTarget = (view: StockRequestView): string =>
  view.jobNumber !== null
    ? ` for job ${view.jobNumber}`
    : view.vanName !== null
      ? ` for ${view.vanName}`
      : "";

export interface NewStockRequest {
  readonly requestedByUserId: string;
  readonly itemId: string;
  readonly quantity: string;
  readonly jobId: string | null;
  /** A top-up for this van, instead of stock for a job. */
  readonly vanId?: string | null;
  /** Office and Admin may ask for any van; an engineer only for one they drive. */
  readonly mayRequestForAnyVan?: boolean;
  readonly note: string | null;
  /** Set only by a basket, so its lines can be shown together. */
  readonly batchId?: string | undefined;
}

export interface NewStockRequestBasket {
  readonly requestedByUserId: string;
  readonly jobId: string | null;
  readonly vanId?: string | null;
  readonly mayRequestForAnyVan?: boolean;
  readonly note: string | null;
  readonly lines: readonly { readonly itemId: string; readonly quantity: string }[];
}

export interface Decision {
  readonly requestId: string;
  readonly decidedByUserId: string;
  readonly decisionNote: string | null;
  /** Approval may amend the quantity; rejection never does. */
  readonly quantity?: string | undefined;
  /** For a van top-up: the store the parts are taken from. */
  readonly sourceLocationId?: string | undefined;
  readonly scopeActivityToActor: boolean;
}

interface RequestRow {
  readonly id: string;
  readonly item_id: string;
  readonly job_id: string | null;
  readonly van_id: string | null;
  readonly quantity: string;
  readonly status: string;
  readonly requested_by_user_id: string;
}

/**
 * Stock requests are demand, not stock. A pending request changes nothing;
 * approving one against a job creates an ordinary reservation through the same
 * stock engine a person would use, so availability arithmetic and the ledger
 * keep their single path. A request without a job is a note that the business
 * needs more of something — it is recorded and approved, but commits nothing.
 */
export class StockRequestsService {
  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly stock: StockService,
  ) {}

  public async list(query: StockRequestQuery): Promise<StockRequestListResponse> {
    const { rows, total } = await listStockRequests(this.database, query);

    return { rows, total, limit: query.limit, offset: query.offset };
  }

  public async create(input: NewStockRequest): Promise<StockRequestView> {
    return this.database.transaction().execute((tx) => this.createInTransaction(tx, input));
  }

  public async createInTransaction(
    database: Kysely<StockControlDatabase> | Transaction<StockControlDatabase>,
    input: NewStockRequest,
  ): Promise<StockRequestView> {
    const quantity = parseQuantity(input.quantity);

    if (quantity === null || quantity <= 0) {
      throw new ApplicationFailureException(
        validationFailed({ quantity: ["Enter a quantity greater than zero."] }),
      );
    }

    await this.requireActiveItem(database, input.itemId);

    if (input.jobId !== null) {
      await this.requireOpenJob(database, input.jobId);
    }

    const vanId = input.vanId ?? null;

    if (vanId !== null) {
      await this.requireVanToRestock(database, vanId, input);
    }

    const id = randomUUID();

    await database
      .withSchema(SCHEMA)
      .insertInto("stock_requests")
      .values({
        id,
        reference: await this.nextReference(database),
        item_id: input.itemId,
        job_id: input.jobId,
        van_id: vanId,
        quantity: input.quantity,
        note: input.note,
        status: "Pending",
        requested_by_user_id: input.requestedByUserId,
        decided_by_user_id: null,
        decided_at: null,
        decision_note: null,
        reservation_id: null,
        batch_id: input.batchId ?? null,
      })
      .execute();

    const view = await this.requireView(database, id);

    /* A basket raises one alert for all its lines, from `createBasket`. */
    if (input.batchId === undefined) {
      await raiseAlert(
        database,
        await officeUserIds(database),
        {
          kind: "NewRequest",
          title: `New request from ${view.requestedByName}`,
          body: `${formatQuantityCompact(quantity)} ${view.unit} of ${view.itemName}${requestTarget(view)}.`,
          link: "/requests",
        },
        new Date(),
      );
    }

    return view;
  }

  /**
   * Several parts asked for at once. Every line is an ordinary request, in one
   * transaction, so a bad line (an archived item, say) refuses the whole basket
   * rather than sending half of what somebody asked for.
   */
  public async createBasket(input: NewStockRequestBasket): Promise<readonly StockRequestView[]> {
    if (input.lines.length === 0) {
      throw new ApplicationFailureException(
        validationFailed({ lines: ["Add at least one part to ask for."] }),
      );
    }

    if (input.lines.length > MAX_BASKET_LINES) {
      throw new ApplicationFailureException(
        validationFailed({
          lines: [`Ask for up to ${String(MAX_BASKET_LINES)} parts at a time.`],
        }),
      );
    }

    if (new Set(input.lines.map((line) => line.itemId)).size !== input.lines.length) {
      throw new ApplicationFailureException(
        validationFailed({ lines: ["Each part can only be on the request once."] }),
      );
    }

    const batchId = randomUUID();

    return this.database.transaction().execute(async (tx) => {
      const created: StockRequestView[] = [];

      for (const line of input.lines) {
        created.push(
          await this.createInTransaction(tx, {
            requestedByUserId: input.requestedByUserId,
            itemId: line.itemId,
            quantity: line.quantity,
            jobId: input.jobId,
            vanId: input.vanId ?? null,
            mayRequestForAnyVan: input.mayRequestForAnyVan ?? false,
            note: input.note,
            batchId,
          }),
        );
      }

      const first = created[0];

      if (first !== undefined) {
        await raiseAlert(
          tx,
          await officeUserIds(tx),
          {
            kind: "NewRequest",
            title: `New request from ${first.requestedByName}`,
            body:
              created.length === 1
                ? `${formatQuantityCompact(quantityFromDatabase(first.quantity))} ${first.unit} of ${first.itemName}${requestTarget(first)}.`
                : `${String(created.length)} parts${requestTarget(first)}, starting with ${first.itemName}.`,
            link: "/requests",
          },
          new Date(),
        );
      }

      return created;
    });
  }

  /**
   * Approving with a job commits the stock. If the reserve is refused — most
   * often because availability moved since the request was raised — the refusal
   * propagates and the request stays Pending, so it can be approved again once
   * stock arrives rather than being lost in a half-decided state.
   */
  public async approve(decision: Decision): Promise<StockRequestView> {
    return this.database.transaction().execute((tx) => this.approveInTransaction(tx, decision));
  }

  public async approveInTransaction(
    database: StockTransaction,
    decision: Decision,
  ): Promise<StockRequestView> {
    const request = await this.requirePending(database, decision.requestId);
    const quantity = decision.quantity ?? request.quantity;
    const parsed = parseQuantity(quantity);

    if (parsed === null || parsed <= 0) {
      throw new ApplicationFailureException(
        validationFailed({ quantity: ["Enter a quantity greater than zero."] }),
      );
    }

    const reservationId =
      request.job_id === null
        ? null
        : await this.reserveFor(database, request.job_id, request.item_id, parsed, decision);

    if (request.van_id !== null) {
      await this.topUpVan(database, request, parsed, decision);
    }

    await database
      .withSchema(SCHEMA)
      .updateTable("stock_requests")
      .set({
        status: "Approved",
        quantity,
        decided_by_user_id: decision.decidedByUserId,
        decided_at: new Date(),
        decision_note: decision.decisionNote,
        reservation_id: reservationId,
        updated_at: new Date(),
      })
      .where("id", "=", request.id)
      .execute();

    const view = await this.requireView(database, request.id);
    await this.tellRequester(database, request.requested_by_user_id, decision, {
      title: "Your request was approved",
      body: `${formatQuantityCompact(parsed)} ${view.unit} of ${view.itemName}${requestTarget(view)}.`,
    });

    return view;
  }

  public async reject(decision: Decision): Promise<StockRequestView> {
    return this.database.transaction().execute((tx) => this.rejectInTransaction(tx, decision));
  }

  public async rejectInTransaction(
    database: StockTransaction,
    decision: Decision,
  ): Promise<StockRequestView> {
    const request = await this.requirePending(database, decision.requestId);

    if (decision.decisionNote === null || decision.decisionNote.length === 0) {
      throw new ApplicationFailureException(
        validationFailed({ decisionNote: ["Say why this request is being turned down."] }),
      );
    }

    await database
      .withSchema(SCHEMA)
      .updateTable("stock_requests")
      .set({
        status: "Rejected",
        decided_by_user_id: decision.decidedByUserId,
        decided_at: new Date(),
        decision_note: decision.decisionNote,
        updated_at: new Date(),
      })
      .where("id", "=", request.id)
      .execute();

    const view = await this.requireView(database, request.id);
    await this.tellRequester(database, request.requested_by_user_id, decision, {
      title: "Your request was turned down",
      body: `${view.itemName}${requestTarget(view)}: ${decision.decisionNote}`,
    });

    return view;
  }

  /** Not worth an alert when somebody decides their own request. */
  private async tellRequester(
    database: StockTransaction,
    requesterId: string,
    decision: Decision,
    message: { readonly title: string; readonly body: string },
  ): Promise<void> {
    if (requesterId === decision.decidedByUserId) return;

    await raiseAlert(
      database,
      [requesterId],
      { kind: "RequestDecided", ...message, link: "/requests" },
      new Date(),
    );
  }

  /** Only the person who raised a request may withdraw it, and only while it waits. */
  public async cancel(requestId: string, actorUserId: string): Promise<StockRequestView> {
    return this.database
      .transaction()
      .execute((tx) => this.cancelInTransaction(tx, requestId, actorUserId));
  }

  public async cancelInTransaction(
    database: Kysely<StockControlDatabase> | Transaction<StockControlDatabase>,
    requestId: string,
    actorUserId: string,
  ): Promise<StockRequestView> {
    const request = await this.requirePending(database, requestId);

    if (request.requested_by_user_id !== actorUserId) {
      throw new ApplicationFailureException(
        validationFailed({ request: ["Only the person who raised a request can withdraw it."] }),
      );
    }

    await database
      .withSchema(SCHEMA)
      .updateTable("stock_requests")
      .set({
        status: "Cancelled",
        decided_by_user_id: actorUserId,
        decided_at: new Date(),
        updated_at: new Date(),
      })
      .where("id", "=", requestId)
      .execute();

    return this.requireView(database, requestId);
  }

  private async reserveFor(
    database: StockTransaction,
    jobId: string,
    itemId: string,
    quantity: Quantity,
    decision: Decision,
  ): Promise<string | null> {
    const result = await this.stock.reserveInTransaction(database, {
      actorUserId: decision.decidedByUserId,
      scopeActivityToActor: decision.scopeActivityToActor,
      jobId,
      itemId,
      quantity,
    });

    return result.reservationId;
  }

  /**
   * A top-up is the office's go-ahead followed by an ordinary transfer from a
   * store, so the ledger shows the stock arriving and nothing moves until the
   * office has said yes. If the store has too little the refusal propagates and
   * the request stays pending, exactly as a refused reservation does.
   */
  private async topUpVan(
    database: StockTransaction,
    request: RequestRow,
    quantity: Quantity,
    decision: Decision,
  ): Promise<void> {
    if (request.van_id === null) return;

    if (decision.sourceLocationId === undefined) {
      throw new ApplicationFailureException(
        validationFailed({ sourceLocationId: ["Choose the store the parts are taken from."] }),
      );
    }

    await this.stock.transferInTransaction(database, {
      actorUserId: decision.decidedByUserId,
      scopeActivityToActor: decision.scopeActivityToActor,
      itemId: request.item_id,
      fromLocationId: decision.sourceLocationId,
      toLocationId: request.van_id,
      quantity,
    });
  }

  private async requireVanToRestock(
    database: Kysely<StockControlDatabase> | Transaction<StockControlDatabase>,
    vanId: string,
    input: NewStockRequest,
  ): Promise<void> {
    if (input.jobId !== null) {
      throw new ApplicationFailureException(
        validationFailed({ vanId: ["A request is for a job or for a van, not both."] }),
      );
    }

    const van = await database
      .withSchema(SCHEMA)
      .selectFrom("locations")
      .select(["id", "is_active"])
      .where("id", "=", vanId)
      .where("kind", "=", "Van")
      .executeTakeFirst();

    if (van === undefined || !van.is_active) {
      throw new ApplicationFailureException(
        validationFailed({ vanId: ["Choose one of your vans."] }),
      );
    }

    if (input.mayRequestForAnyVan !== true) {
      const drives = await database
        .withSchema(SCHEMA)
        .selectFrom("van_assignments")
        .select("user_id")
        .where("van_location_id", "=", vanId)
        .where("user_id", "=", input.requestedByUserId)
        .executeTakeFirst();

      if (drives === undefined) {
        throw new ApplicationFailureException(
          validationFailed({ vanId: ["Choose one of your vans."] }),
        );
      }
    }
  }

  private async requirePending(
    database: Kysely<StockControlDatabase> | Transaction<StockControlDatabase>,
    requestId: string,
  ): Promise<RequestRow> {
    const row = (await database
      .withSchema(SCHEMA)
      .selectFrom("stock_requests")
      .select(["id", "item_id", "job_id", "van_id", "quantity", "status", "requested_by_user_id"])
      .where("id", "=", requestId)
      /*
       * Held until the decision commits. Read without the lock, two people
       * approving the same request (or one approving as another cancelled it)
       * both saw "Pending", both reserved stock, and one reservation was left
       * open with nothing pointing at it.
       */
      .forUpdate()
      .executeTakeFirst()) as RequestRow | undefined;

    if (row === undefined) {
      throw new ApplicationFailureException(
        resourceUnavailable({ detail: "That request was not found." }),
      );
    }

    if (row.status !== "Pending") {
      throw new ApplicationFailureException(
        validationFailed({
          status: [`That request has already been ${row.status.toLowerCase()}.`],
        }),
      );
    }

    return row;
  }

  private async requireActiveItem(
    database: Kysely<StockControlDatabase> | Transaction<StockControlDatabase>,
    itemId: string,
  ): Promise<void> {
    const item = await database
      .withSchema(SCHEMA)
      .selectFrom("items")
      .select("id")
      .where("id", "=", itemId)
      .where("is_active", "=", true)
      .executeTakeFirst();

    if (item === undefined) {
      throw new ApplicationFailureException(
        validationFailed({ itemId: ["Choose an item that is still in use."] }),
      );
    }
  }

  private async requireOpenJob(
    database: Kysely<StockControlDatabase> | Transaction<StockControlDatabase>,
    jobId: string,
  ): Promise<void> {
    const job = await database
      .withSchema(SCHEMA)
      .selectFrom("jobs")
      .select("id")
      .where("id", "=", jobId)
      .where("status", "=", "Open")
      .executeTakeFirst();

    if (job === undefined) {
      throw new ApplicationFailureException(
        validationFailed({ jobId: ["Choose a job that is still open."] }),
      );
    }
  }

  private async requireView(
    database: Kysely<StockControlDatabase> | Transaction<StockControlDatabase>,
    requestId: string,
  ): Promise<StockRequestView> {
    const { rows } = await listStockRequests(database, {
      id: requestId,
      limit: 1,
      offset: 0,
    });
    const [request] = rows;

    if (request === undefined) {
      throw new ApplicationFailureException(
        resourceUnavailable({ detail: "That request could not be read back." }),
      );
    }

    return request;
  }

  /** REQ-0001, REQ-0002, … continuing from the highest existing reference. */
  private async nextReference(
    database: Kysely<StockControlDatabase> | Transaction<StockControlDatabase>,
  ): Promise<string> {
    const row = await database
      .withSchema(SCHEMA)
      .selectFrom("stock_requests")
      .select((builder) => [
        builder.fn
          .max<number>(sql<number>`nullif(regexp_replace(reference, '\\D', '', 'g'), '')::bigint`)
          .as("highest"),
      ])
      .where("reference", "like", "REQ-%")
      .executeTakeFirst();

    return `REQ-${String(Number(row?.highest ?? 0) + 1).padStart(4, "0")}`;
  }
}

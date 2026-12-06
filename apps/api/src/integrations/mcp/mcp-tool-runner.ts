import {
  resourceUnavailable,
  roleHasCapability,
  type DashboardResponse,
  type ImageUploadRequest,
  type ReceiptReviewSuggestionInput,
  type UserRole,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely, Transaction } from "kysely";

import type { DashboardService } from "../../dashboard/dashboard.service";
import type { CatalogueService } from "../../inventory/catalogue.service";
import { requireQuantity, type StockService } from "../../inventory/stock.service";
import type { JobsService } from "../../jobs/jobs.service";
import type { LocationsService } from "../../locations/locations.service";
import { listOpenReservations } from "../../persistence/read-models";
import type { StockRequestsService } from "../../requests/requests.service";
import {
  listReceiptReviews,
  saveReceiptReviewSuggestions,
} from "../../stock-capture/receipt-review";
import type { UsersService } from "../../users/users.service";

/*
 * What a StockControl tool does once it has been authorised and its arguments
 * validated. Both the MCP endpoint and the in-app assistant call these, which
 * is the point: a tool added or fixed here behaves identically for an AI client
 * connected over OAuth and for a person typing in the app, and neither can
 * reach a service the other cannot. Authorisation, auditing and idempotency are
 * the callers' business, because they differ — an OAuth grant and its scopes
 * are not a signed-in session.
 */

export interface ToolActor {
  readonly id: string;
  readonly role: UserRole;
}

export interface ToolRunnerServices {
  readonly database: Kysely<StockControlDatabase>;
  readonly dashboard: DashboardService;
  readonly catalogue: CatalogueService;
  readonly stock: StockService;
  readonly jobs: JobsService;
  readonly requests: StockRequestsService;
  readonly locations: LocationsService;
  readonly users: UsersService;
}

const asString = (value: unknown): string => value as string;
const asOptionalString = (value: unknown): string | undefined => value as string | undefined;
const asNumber = (value: unknown): number => value as number;

/** `undefined` leaves a field alone; `null` clears it. */
const optionalField = <T>(
  input: Readonly<Record<string, unknown>>,
  field: string,
): Readonly<Record<string, T>> =>
  Object.prototype.hasOwnProperty.call(input, field) && input[field] !== undefined
    ? ({ [field]: input[field] } as Readonly<Record<string, T>>)
    : {};

export const operationalSummary = (
  dashboard: DashboardResponse,
): Readonly<Record<string, unknown>> => {
  if (dashboard.role === "Engineer") {
    return {
      role: dashboard.role,
      assignedJobCount: dashboard.myJobs.length,
      openReservationCount: dashboard.myReservations.length,
      requestCount: dashboard.myRequests.length,
    };
  }
  return {
    role: dashboard.role,
    counts: dashboard.counts,
    lowStockCount: dashboard.lowStock.length,
    pendingRequestCount: dashboard.pendingRequests.length,
    recentTransactionCount: dashboard.recentTransactions.length,
  };
};

/** Every read tool except the two that describe the MCP connection itself. */
export async function runReadTool(
  services: ToolRunnerServices,
  name: string,
  input: Readonly<Record<string, unknown>>,
  actor: ToolActor,
): Promise<unknown> {
  const { catalogue, dashboard, jobs, locations, requests, stock, users } = services;
  const seesEverything = roleHasCapability(actor.role, "viewAllActivity");
  const viewer = {
    viewerUserId: actor.id,
    scopeActivityToViewer: !seesEverything,
  };
  const jobViewer = { ...viewer, restrictToAssignedJobs: !seesEverything };
  switch (name) {
    case "list_receipt_reviews":
      return listReceiptReviews(
        services.database,
        actor.id,
        asNumber(input["limit"]),
        asNumber(input["offset"]),
      );
    case "get_operational_summary": {
      const view = await dashboard.forUser({
        id: actor.id,
        role: actor.role,
      });
      return operationalSummary(view);
    }
    case "get_dashboard":
      return dashboard.forUser({ id: actor.id, role: actor.role });
    case "search_items": {
      const page = await catalogue.listItems({
        search: asOptionalString(input["search"]),
        limit: asNumber(input["limit"]),
        offset: asNumber(input["offset"]),
        activeOnly: true,
        viewerUserId: actor.id,
      });
      return { ...page, hasMore: page.offset + page.rows.length < page.total };
    }
    case "get_item":
      return { item: await stock.itemDetail(asString(input["itemId"]), viewer) };
    case "lookup_item": {
      const match = await catalogue.findByCode(asString(input["code"]));
      if (match === undefined) {
        throw new ApplicationFailureException(
          resourceUnavailable({ detail: "No item matches that code." }),
        );
      }
      return { item: await stock.itemDetail(match.id, viewer) };
    }
    case "list_low_stock_items": {
      const page = await catalogue.listItems({
        limit: asNumber(input["limit"]),
        offset: asNumber(input["offset"]),
        activeOnly: true,
        belowThresholdOnly: true,
        viewerUserId: actor.id,
      });
      return { ...page, hasMore: page.offset + page.rows.length < page.total };
    }
    case "list_transactions": {
      const page = await catalogue.listTransactions({
        itemId: asOptionalString(input["itemId"]),
        jobId: asOptionalString(input["jobId"]),
        from: input["from"] === undefined ? undefined : new Date(asString(input["from"])),
        to: input["to"] === undefined ? undefined : new Date(asString(input["to"])),
        limit: asNumber(input["limit"]),
        offset: asNumber(input["offset"]),
        actorUserId: seesEverything ? undefined : actor.id,
      });
      return { ...page, hasMore: page.offset + page.rows.length < page.total };
    }
    case "list_jobs": {
      const limit = asNumber(input["limit"]);
      const page = await jobs.list({
        status: input["status"] as "Open" | "Closed" | undefined,
        search: asOptionalString(input["search"]),
        limit: limit + 1,
        offset: asNumber(input["offset"]),
        ...(seesEverything ? {} : { assignedTo: actor.id }),
      });
      return {
        jobs: page.slice(0, limit),
        limit,
        offset: asNumber(input["offset"]),
        hasMore: page.length > limit,
      };
    }
    case "get_job":
      return { job: await jobs.detail(asString(input["jobId"]), jobViewer) };
    case "list_reservations":
      return {
        reservations: await listOpenReservations(services.database, {
          limit: asNumber(input["limit"]),
          ...(seesEverything ? {} : { createdByUserId: actor.id }),
        }),
      };
    case "list_stock_requests": {
      const page = await requests.list({
        status: input["status"] as "Pending" | "Approved" | "Rejected" | "Cancelled" | undefined,
        itemId: asOptionalString(input["itemId"]),
        jobId: asOptionalString(input["jobId"]),
        requestedByUserId: roleHasCapability(actor.role, "reviewStockRequests")
          ? undefined
          : actor.id,
        limit: asNumber(input["limit"]),
        offset: asNumber(input["offset"]),
      });
      return { ...page, hasMore: page.offset + page.rows.length < page.total };
    }
    case "list_locations": {
      const limit = asNumber(input["limit"]);
      const page = await catalogue.listLocations({
        limit: limit + 1,
        offset: asNumber(input["offset"]),
        activeOnly: true,
      });
      return {
        locations: page.slice(0, limit),
        limit,
        offset: asNumber(input["offset"]),
        hasMore: page.length > limit,
      };
    }
    case "search_locations":
      return { locations: await locations.search(asString(input["query"])) };
    case "list_maps":
      return { maps: await locations.maps() };
    case "get_map":
      return { map: await locations.map(asString(input["mapId"])) };
    case "list_users":
      return { users: await users.list() };
    case "get_user_activity":
      return users.activity(asString(input["userId"]));
    default:
      throw new Error("Unknown tool.");
  }
}

/** Every write tool, inside a transaction the caller owns. */
export async function runWriteToolInTransaction(
  services: ToolRunnerServices,
  tx: Transaction<StockControlDatabase>,
  name: string,
  input: Readonly<Record<string, unknown>>,
  caller: ToolActor,
): Promise<unknown> {
  const { catalogue, jobs, locations, requests, stock, users } = services;
  const seesEverything = roleHasCapability(caller.role, "viewAllActivity");
  const actor = {
    actorUserId: caller.id,
    scopeActivityToActor: !seesEverything,
  };
  const viewer = {
    viewerUserId: caller.id,
    scopeActivityToViewer: !seesEverything,
  };
  switch (name) {
    case "suggest_receipt_details":
      return saveReceiptReviewSuggestions(
        tx,
        caller.id,
        input["drafts"] as readonly ReceiptReviewSuggestionInput[],
      );
    case "request_stock": {
      const request = await requests.createInTransaction(tx, {
        requestedByUserId: caller.id,
        itemId: asString(input["itemId"]),
        quantity: asString(input["quantity"]),
        jobId: asOptionalString(input["jobId"]) ?? null,
        note: asOptionalString(input["note"]) ?? null,
      });
      return {
        requestId: request.id,
        itemId: request.itemId,
        jobId: request.jobId,
        reservationId: request.reservationId,
      };
    }
    case "cancel_stock_request": {
      const request = await requests.cancelInTransaction(
        tx,
        asString(input["requestId"]),
        caller.id,
      );
      return { requestId: request.id, itemId: request.itemId, jobId: request.jobId };
    }
    case "reserve_stock":
      return stock.reserveInTransaction(tx, {
        ...actor,
        jobId: asString(input["jobId"]),
        itemId: asString(input["itemId"]),
        quantity: requireQuantity(asString(input["quantity"])),
      });
    case "receive_stock":
      return stock.receiveInTransaction(tx, {
        ...actor,
        itemId: asString(input["itemId"]),
        locationId: asString(input["locationId"]),
        quantity: requireQuantity(asString(input["quantity"])),
      });
    case "issue_stock":
      return stock.issueInTransaction(tx, {
        ...actor,
        itemId: asString(input["itemId"]),
        locationId: asString(input["locationId"]),
        quantity: requireQuantity(asString(input["quantity"])),
        jobId: asOptionalString(input["jobId"]) ?? null,
      });
    case "transfer_stock":
      return stock.transferInTransaction(tx, {
        ...actor,
        itemId: asString(input["itemId"]),
        fromLocationId: asString(input["fromLocationId"]),
        toLocationId: asString(input["toLocationId"]),
        quantity: requireQuantity(asString(input["quantity"])),
      });
    case "adjust_stock":
      return stock.adjustInTransaction(tx, {
        ...actor,
        itemId: asString(input["itemId"]),
        locationId: asString(input["locationId"]),
        countedQuantity: requireQuantity(asString(input["countedQuantity"]), "countedQuantity"),
        reason: asString(input["reason"]),
      });
    case "collect_reserved_stock":
      return stock.collectInTransaction(tx, {
        ...actor,
        reservationId: asString(input["reservationId"]),
        sourceLocationId: asString(input["sourceLocationId"]),
        quantity: requireQuantity(asString(input["quantity"])),
      });
    case "release_reservation":
      return stock.releaseInTransaction(tx, {
        ...actor,
        reservationId: asString(input["reservationId"]),
        reason: asString(input["reason"]),
      });
    case "approve_stock_request": {
      const request = await requests.approveInTransaction(tx, {
        requestId: asString(input["requestId"]),
        decidedByUserId: caller.id,
        decisionNote: asOptionalString(input["decisionNote"]) ?? null,
        scopeActivityToActor: actor.scopeActivityToActor,
        ...optionalField<string>(input, "quantity"),
      });
      return {
        requestId: request.id,
        itemId: request.itemId,
        jobId: request.jobId,
        reservationId: request.reservationId,
      };
    }
    case "reject_stock_request": {
      const request = await requests.rejectInTransaction(tx, {
        requestId: asString(input["requestId"]),
        decidedByUserId: caller.id,
        decisionNote: asString(input["decisionNote"]),
        scopeActivityToActor: actor.scopeActivityToActor,
      });
      return { requestId: request.id, itemId: request.itemId, jobId: request.jobId };
    }
    case "create_item": {
      const item = await catalogue.createItemInTransaction(
        tx,
        {
          reference: asOptionalString(input["reference"]) ?? null,
          name: asString(input["name"]),
          unit: asString(input["unit"]),
          barcode: asOptionalString(input["barcode"]) ?? null,
          partNumber: asOptionalString(input["partNumber"]) ?? null,
          lowStockThreshold: asOptionalString(input["lowStockThreshold"]) ?? null,
        },
        viewer,
      );
      return { itemId: item.id };
    }
    case "update_item": {
      const item = await catalogue.updateItemInTransaction(
        tx,
        asString(input["itemId"]),
        {
          ...optionalField<string>(input, "name"),
          ...optionalField<string>(input, "unit"),
          ...optionalField<string | null>(input, "barcode"),
          ...optionalField<string | null>(input, "partNumber"),
          ...optionalField<string | null>(input, "lowStockThreshold"),
          ...optionalField<boolean>(input, "isActive"),
        },
        viewer,
      );
      return { itemId: item.id };
    }
    case "archive_item": {
      const item = await catalogue.updateItemInTransaction(
        tx,
        asString(input["itemId"]),
        { isActive: false },
        viewer,
      );
      return { itemId: item.id };
    }
    case "set_item_cover_photo": {
      const item = await catalogue.setItemPhotoCoverInTransaction(
        tx,
        asString(input["itemId"]),
        asString(input["photoId"]),
        viewer,
      );
      return { itemId: item.id, photoId: asString(input["photoId"]) };
    }
    case "create_job": {
      const job = await jobs.createInTransaction(tx, {
        number: asOptionalString(input["number"]) ?? null,
        name: asString(input["name"]),
        customer: asString(input["customer"]),
      });
      return { jobId: job.id, locationId: job.locationId };
    }
    case "close_job":
      return stock.closeJobInTransaction(tx, caller.id, asString(input["jobId"]));
    case "assign_job":
      await jobs.assignInTransaction(
        tx,
        asString(input["jobId"]),
        asString(input["userId"]),
        caller.id,
      );
      return { jobId: asString(input["jobId"]), userId: asString(input["userId"]) };
    case "unassign_job":
      await jobs.unassignInTransaction(tx, asString(input["jobId"]), asString(input["userId"]));
      return { jobId: asString(input["jobId"]), userId: asString(input["userId"]) };
    case "archive_location":
      return locations.archiveInTransaction(tx, asString(input["locationId"]));
    case "delete_location":
      return locations.removeInTransaction(tx, asString(input["locationId"]));
    case "archive_map":
      return locations.archiveMapInTransaction(tx, asString(input["mapId"]), caller.id);
    case "update_user": {
      const user = await users.updateInTransaction(tx, caller.id, asString(input["userId"]), {
        ...optionalField<string>(input, "username"),
        ...optionalField<string | null>(input, "email"),
        ...optionalField<string>(input, "displayName"),
        ...optionalField<"Engineer" | "Office" | "Admin">(input, "role"),
        ...optionalField<boolean>(input, "isActive"),
      });
      return { userId: user.id };
    }
    case "deactivate_user": {
      const user = await users.updateInTransaction(tx, caller.id, asString(input["userId"]), {
        isActive: false,
      });
      return { userId: user.id };
    }
    case "create_map": {
      const map = await locations.createMapInTransaction(
        tx,
        { code: asString(input["code"]), name: asString(input["name"]) },
        caller.id,
      );
      return { mapId: map.mapId };
    }
    case "upload_item_photo": {
      const upload: ImageUploadRequest = {
        originalFileName: asString(input["originalFileName"]),
        mediaType: input["mediaType"] as "image/png" | "image/jpeg",
        contentBase64: asString(input["contentBase64"]),
      };
      const { item, photoId } = await catalogue.uploadItemPhotoInTransaction(
        tx,
        asString(input["itemId"]),
        caller.id,
        upload,
        viewer,
      );
      return { itemId: item.id, photoId };
    }
    case "delete_item_photo": {
      const { item, objectKey } = await catalogue.deleteItemPhotoInTransaction(
        tx,
        asString(input["itemId"]),
        asString(input["photoId"]),
        viewer,
      );
      // `objectKey` is not one of compactWriteResult's known keys, so it
      // never reaches the audit receipt or the JSON-RPC response — it only
      // carries as far as runWrite, which deletes the storage object after
      // this transaction has actually committed. See
      // PhotosService.deleteItemPhotoInTransaction for why that ordering
      // matters.
      return { itemId: item.id, photoId: asString(input["photoId"]), objectKey };
    }
    case "create_user": {
      const user = await users.createInTransaction(tx, {
        username: asString(input["username"]),
        displayName: asString(input["displayName"]),
        role: asString(input["role"]),
        ...optionalField<string>(input, "email"),
      });
      return { userId: user.id };
    }
    default:
      throw new Error("Unknown write tool.");
  }
}

import { Body, Controller, Delete, Get, Inject, Param, Post, Query, Req } from "@nestjs/common";
import type {
  BookOutResponse,
  JobListResponse,
  JobResponse,
  JobStatus,
  StockOperationResponse,
} from "@stockcontrol/contracts";
import {
  jobEventNoteMaxLength,
  jobStatuses,
  roleHasCapability,
  validationFailed,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { canViewAllActivity, currentUser, requireCapability } from "../auth/request-context";
import {
  bodyOf,
  optionalText,
  requireBoundedText,
  requireText,
  singleQueryValue,
} from "../inventory/request-parsing";
import type { JobStockService } from "../inventory/job-stock.service";
import { requireQuantity, type StockService } from "../inventory/stock.service";
import { parseOfflineIntent } from "../persistence/offline-commands";
import type { JobDetailOptions, JobsService } from "./jobs.service";

/** An Engineer sees their own record of a job's movements, not everyone's. */
function viewerOf(request: FastifyRequest): JobDetailOptions {
  return {
    viewerUserId: currentUser(request).id,
    scopeActivityToViewer: !canViewAllActivity(request),
  };
}

/** A picker asks for a handful; nobody needs a hundred rows in one answer, so the ceiling is generous but fixed. */
const MAX_JOB_PAGE = 50;

function pageSizeOf(value: string): number {
  const size = Number(value);

  if (!Number.isInteger(size) || size < 1 || size > MAX_JOB_PAGE) {
    throw new ApplicationFailureException(
      validationFailed({ limit: [`Ask for between 1 and ${MAX_JOB_PAGE} jobs.`] }),
    );
  }

  return size;
}

@Controller()
export class JobsController {
  public constructor(
    @Inject(API_TOKENS.jobsService) private readonly jobs: JobsService,
    @Inject(API_TOKENS.stockService) private readonly stock: StockService,
    @Inject(API_TOKENS.jobStockService) private readonly jobStock: JobStockService,
  ) {}

  @Get("jobs")
  public async list(
    @Req() request: FastifyRequest,
    @Query("status") rawStatus?: unknown,
    @Query("search") rawSearch?: unknown,
    @Query("assignedTo") rawAssignedTo?: unknown,
    @Query("limit") rawLimit?: unknown,
    @Query("mineFirst") rawMineFirst?: unknown,
  ): Promise<JobListResponse> {
    requireCapability(request, "view");
    const status = singleQueryValue(rawStatus, "status");
    const search = singleQueryValue(rawSearch, "search");
    const assignedTo = singleQueryValue(rawAssignedTo, "assignedTo");
    const limit = singleQueryValue(rawLimit, "limit");
    const filter = (jobStatuses as readonly string[]).includes(status ?? "")
      ? (status as JobStatus)
      : undefined;

    return {
      jobs: await this.jobs.list({
        status: filter,
        search,
        ...(assignedTo === undefined || assignedTo.length === 0 ? {} : { assignedTo }),
        ...(limit === undefined ? {} : { limit: pageSizeOf(limit) }),
        ...(singleQueryValue(rawMineFirst, "mineFirst") === "true"
          ? { mineFirstFor: currentUser(request).id }
          : {}),
      }),
    };
  }

  @Get("jobs/:id")
  public async detail(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<JobResponse> {
    requireCapability(request, "view");

    return { job: await this.jobs.detail(id, viewerOf(request)) };
  }

  @Post("jobs")
  public async create(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<JobResponse> {
    requireCapability(request, "manageJobs");
    const body = bodyOf(rawBody);

    return {
      job: await this.jobs.create(
        {
          number: optionalText(body, "number"),
          name: requireText(body, "name", "a job name"),
          customer: requireText(body, "customer", "a customer"),
        },
        viewerOf(request),
      ),
    };
  }

  @Post("jobs/:id/assignments")
  public async assign(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<JobResponse> {
    const user = requireCapability(request, "manageJobs");
    const body = bodyOf(rawBody);

    await this.jobs.assign(id, requireText(body, "userId", "someone to assign"), user.id);

    return { job: await this.jobs.detail(id, viewerOf(request)) };
  }

  @Delete("jobs/:id/assignments/:userId")
  public async unassign(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Param("userId") userId: string,
  ): Promise<JobResponse> {
    requireCapability(request, "manageJobs");
    await this.jobs.unassign(id, userId);

    return { job: await this.jobs.detail(id, viewerOf(request)) };
  }

  @Post("jobs/:id/close")
  public async close(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<JobResponse> {
    const user = requireCapability(request, "manageJobs");
    await this.stock.closeJob(user.id, id);

    return { job: await this.jobs.detail(id, viewerOf(request)) };
  }

  @Post("jobs/:id/reservations")
  public async reserve(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<StockOperationResponse> {
    const user = requireCapability(request, "reserve");
    const body = bodyOf(rawBody);

    return this.stock.reserve({
      actorUserId: user.id,
      scopeActivityToActor: !canViewAllActivity(request),
      jobId: id,
      itemId: requireText(body, "itemId", "an item to reserve"),
      quantity: requireQuantity(requireText(body, "quantity", "a quantity")),
    });
  }

  /**
   * Book stock to a job from where it sits: reserve what is not already
   * reserved, then collect it all, in one step. Both capabilities are required
   * because it does both things, so a role that could do only one cannot use
   * this to do the other.
   */
  @Post("jobs/:id/book-out")
  public async bookOut(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<BookOutResponse> {
    requireCapability(request, "reserve");
    const user = requireCapability(request, "collect");
    const body = bodyOf(rawBody);
    const itemId = requireText(body, "itemId", "an item");
    const sourceLocationId = requireText(body, "sourceLocationId", "the location to take it from");
    const quantity = requireText(body, "quantity", "a quantity");
    const offline = parseOfflineIntent(body, [id, itemId, sourceLocationId, quantity]);

    return this.stock.bookToJob({
      actorUserId: user.id,
      scopeActivityToActor: !canViewAllActivity(request),
      jobId: id,
      itemId,
      sourceLocationId,
      quantity: requireQuantity(quantity),
      ...(offline === undefined ? {} : { offline }),
    });
  }

  /** Takes back a book-out within seconds of making it, by the person who made it. */
  @Post("stock/undo-book-out")
  public async undoBookOut(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<StockOperationResponse> {
    const user = requireCapability(request, "collect");
    const body = bodyOf(rawBody);
    const ids: unknown = body["transactionIds"];

    if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== "string")) {
      throw new ApplicationFailureException(
        validationFailed({ transactionIds: ["Say which booking to undo."] }),
      );
    }

    return this.jobStock.undoBookOut({
      actorUserId: user.id,
      scopeActivityToActor: !canViewAllActivity(request),
      transactionIds: ids as readonly string[],
    });
  }

  @Post("jobs/:id/put-back")
  public async putBack(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<StockOperationResponse> {
    const user = requireCapability(request, "collect");
    const body = bodyOf(rawBody);
    const itemId = requireText(body, "itemId", "an item");
    const quantity = requireText(body, "quantity", "a quantity");
    const destinationLocationId = requireText(
      body,
      "destinationLocationId",
      "where to put it back",
    );
    const offline = parseOfflineIntent(body, [id, itemId, quantity, destinationLocationId]);

    return this.jobStock.putBack({
      actorUserId: user.id,
      scopeActivityToActor: !canViewAllActivity(request),
      jobId: id,
      itemId,
      quantity: requireQuantity(quantity),
      destinationLocationId,
      ...(offline === undefined ? {} : { offline }),
    });
  }

  /**
   * An assigned engineer, or the office on their behalf, says a job is done;
   * only the office signs it off by closing it. Finishing issues what was used
   * and puts back what is going back, so it needs both of the capabilities
   * those movements need.
   */
  @Post("jobs/:id/finish")
  public async finish(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<JobResponse> {
    requireCapability(request, "issue");
    const user = requireCapability(request, "collect");
    const body = bodyOf(rawBody);
    const lines: unknown = body["lines"];

    if (!Array.isArray(lines)) {
      throw new ApplicationFailureException(
        validationFailed({ lines: ["Say what happened to each part on site."] }),
      );
    }

    const destinationLocationId = optionalText(body, "destinationLocationId") ?? null;
    const parsedLines = lines.map((line: unknown) => {
      const entry = bodyOf(line);

      return {
        itemId: requireText(entry, "itemId", "an item"),
        used: requireText(entry, "used", "a quantity used"),
        putBack: requireText(entry, "putBack", "a quantity to put back"),
      };
    });
    const offline = parseOfflineIntent(body, [id, destinationLocationId, parsedLines]);

    await this.jobStock.finish({
      actorUserId: user.id,
      scopeActivityToActor: !canViewAllActivity(request),
      jobId: id,
      onlyIfAssigned: !roleHasCapability(user.role, "manageJobs"),
      destinationLocationId,
      lines: parsedLines,
      ...(offline === undefined ? {} : { offline }),
    });

    return { job: await this.jobs.detail(id, viewerOf(request)) };
  }

  /** The office says a finish is not right; the engineer is told and can finish again. */
  @Post("jobs/:id/send-back")
  public async sendBack(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<JobResponse> {
    const user = requireCapability(request, "manageJobs");

    await this.jobStock.sendBack({
      actorUserId: user.id,
      jobId: id,
      reason: requireBoundedText(bodyOf(rawBody), "reason", "a reason", jobEventNoteMaxLength),
    });

    return { job: await this.jobs.detail(id, viewerOf(request)) };
  }

  @Post("jobs/:id/reopen")
  public async reopen(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<JobResponse> {
    const user = requireCapability(request, "manageJobs");

    await this.jobStock.reopen({
      actorUserId: user.id,
      jobId: id,
      reason: requireBoundedText(bodyOf(rawBody), "reason", "a reason", jobEventNoteMaxLength),
    });

    return { job: await this.jobs.detail(id, viewerOf(request)) };
  }

  @Post("reservations/:id/collect")
  public async collect(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<StockOperationResponse> {
    const user = requireCapability(request, "collect");
    const body = bodyOf(rawBody);
    const sourceLocationId = requireText(body, "sourceLocationId", "the location to collect from");
    const quantity = requireText(body, "quantity", "a quantity");
    const offline = parseOfflineIntent(body, [id, sourceLocationId, quantity]);

    return this.stock.collect({
      actorUserId: user.id,
      scopeActivityToActor: !canViewAllActivity(request),
      reservationId: id,
      sourceLocationId,
      quantity: requireQuantity(quantity),
      ...(offline === undefined ? {} : { offline }),
    });
  }

  @Post("reservations/:id/release")
  public async release(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<StockOperationResponse> {
    const user = requireCapability(request, "releaseReservation");
    const body = bodyOf(rawBody);

    return this.stock.release({
      actorUserId: user.id,
      scopeActivityToActor: !canViewAllActivity(request),
      reservationId: id,
      reason: requireText(body, "reason", "a reason for releasing this reservation"),
    });
  }
}

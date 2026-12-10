import { Controller, Get, Inject, Query, Req } from "@nestjs/common";
import {
  activityLogWindows,
  validationFailed,
  type ActivityLogWindow,
  type AuditEventListResponse,
  type OwnSignInsResponse,
  type SecurityOverviewResponse,
  type UsageResponse,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { currentUser, requireCapability } from "../auth/request-context";
import { isUuid, parsePaging } from "../inventory/request-parsing";
import type { ActivityLogService } from "./activity-log.service";
import { deviceLabelFrom } from "./device-label";

const windowOf = (value: string | undefined, fallback: ActivityLogWindow): ActivityLogWindow => {
  if (value === undefined || value === "") return fallback;
  const days = activityLogWindows.find((candidate) => String(candidate) === value);
  if (days === undefined) {
    throw new ApplicationFailureException(
      validationFailed({ days: [`Choose ${activityLogWindows.join(", ")} days.`] }),
    );
  }
  return days;
};

/**
 * Admin-only, and read-only: nothing here can alter what it shows, and opening
 * a tab never starts an AI request. `mine` is the exception, because everybody
 * is entitled to see how their own account has been used.
 */
@Controller("activity-log")
export class ActivityLogController {
  public constructor(
    @Inject(API_TOKENS.activityLogService) private readonly log: ActivityLogService,
  ) {}

  @Get("security")
  public security(
    @Req() request: FastifyRequest,
    @Query("days") days?: string,
  ): Promise<SecurityOverviewResponse> {
    requireCapability(request, "viewActivityLog");
    return this.log.security(windowOf(days, 7));
  }

  @Get("audit")
  public audit(
    @Req() request: FastifyRequest,
    @Query("days") days?: string,
    @Query("area") area?: string,
    @Query("userId") userId?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ): Promise<AuditEventListResponse> {
    requireCapability(request, "viewActivityLog");
    const paging = parsePaging(limit, offset);

    if (userId !== undefined && userId !== "" && !isUuid(userId)) {
      throw new ApplicationFailureException(validationFailed({ userId: ["Choose a person."] }));
    }

    return this.log.audit({
      days: windowOf(days, 30),
      ...(area === undefined || area === "" ? {} : { area }),
      ...(userId === undefined || userId === "" ? {} : { userId }),
      limit: paging.limit,
      offset: paging.offset,
    });
  }

  @Get("usage")
  public usage(
    @Req() request: FastifyRequest,
    @Query("days") days?: string,
  ): Promise<UsageResponse> {
    requireCapability(request, "viewActivityLog");
    return this.log.usage(windowOf(days, 30));
  }

  @Get("mine")
  public mine(@Req() request: FastifyRequest): Promise<OwnSignInsResponse> {
    return this.log.ownSignIns(
      currentUser(request).id,
      deviceLabelFrom(request.headers["user-agent"]),
    );
  }
}

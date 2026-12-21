import { Body, Controller, Get, Headers, Inject, Post, Put, Query, Req } from "@nestjs/common";
import {
  usageStatisticsAudiences,
  usageStatisticsWindows,
  validationFailed,
  type UsagePreference,
  type UsageStatisticsAudience,
  type UsageStatisticsResponse,
  type UsageStatisticsWindow,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";

import { deviceLabelFrom, isPhoneLabel } from "../activity-log/device-label";
import { API_TOKENS } from "../api.tokens";
import { currentUser, requireCapability } from "../auth/request-context";
import { parseUsageBatch } from "./usage-event-parsing";
import type { UsageStatisticsService } from "./usage-statistics.service";

const windowOf = (value: string | undefined): UsageStatisticsWindow => {
  if (value === undefined || value === "") return 30;
  const days = usageStatisticsWindows.find((candidate) => String(candidate) === value);
  if (days === undefined) {
    throw new ApplicationFailureException(
      validationFailed({ days: [`Choose ${usageStatisticsWindows.join(", ")} days.`] }),
    );
  }
  return days;
};

const audienceOf = (value: string | undefined): UsageStatisticsAudience => {
  if (value === undefined || value === "") return "all";
  const audience = usageStatisticsAudiences.find((candidate) => candidate === value);
  if (audience === undefined) {
    throw new ApplicationFailureException(
      validationFailed({ audience: ["Choose everyone, Engineers or Office."] }),
    );
  }
  return audience;
};

/**
 * Counting is open to everybody who is signed in, because everybody's use is
 * what is counted. Reading the figures is the Maintainer's alone.
 */
@Controller("usage-statistics")
export class UsageStatisticsController {
  public constructor(
    @Inject(API_TOKENS.usageStatisticsService) private readonly usage: UsageStatisticsService,
  ) {}

  @Post("events")
  public async record(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
    @Headers("user-agent") userAgent?: string,
  ): Promise<{ readonly recorded: number }> {
    const user = requireCapability(request, "view");
    const batch = parseUsageBatch(rawBody);

    if (batch === null) {
      throw new ApplicationFailureException(
        validationFailed({ events: ["Send a visit code and up to 50 events."] }),
      );
    }

    const device = isPhoneLabel(deviceLabelFrom(userAgent)) ? "phone" : "desktop";

    return { recorded: await this.usage.record(user, device, batch) };
  }

  @Get("preference")
  public preference(@Req() request: FastifyRequest): Promise<UsagePreference> {
    return this.usage.preference(currentUser(request).id);
  }

  @Put("preference")
  public setPreference(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<UsagePreference> {
    const body =
      typeof rawBody === "object" && rawBody !== null ? (rawBody as Record<string, unknown>) : {};
    const enabled = body["enabled"];
    const noticeSeen = body["noticeSeen"];

    if (
      (enabled !== undefined && typeof enabled !== "boolean") ||
      (noticeSeen !== undefined && noticeSeen !== true) ||
      (enabled === undefined && noticeSeen === undefined)
    ) {
      throw new ApplicationFailureException(validationFailed({ enabled: ["Choose on or off."] }));
    }

    return this.usage.setPreference(currentUser(request).id, {
      ...(typeof enabled === "boolean" ? { enabled } : {}),
      ...(noticeSeen === true ? { noticeSeen } : {}),
    });
  }

  @Get("report")
  public report(
    @Req() request: FastifyRequest,
    @Query("days") days?: string,
    @Query("audience") audience?: string,
  ): Promise<UsageStatisticsResponse> {
    requireCapability(request, "viewUsageStatistics");
    return this.usage.report(windowOf(days), audienceOf(audience));
  }
}

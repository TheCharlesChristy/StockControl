import { Controller, Get, Inject, Query, Req } from "@nestjs/common";
import type { BillingOverviewResponse } from "@stockcontrol/contracts";
import type { FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { requireCapability } from "../auth/request-context";
import type { BillingService } from "./billing.service";

@Controller("billing")
export class BillingController {
  public constructor(@Inject(API_TOKENS.billingService) private readonly billing: BillingService) {}

  /**
   * Read-only, and it never starts an AI request: the AI half comes from the
   * usage ledger, the hosting half from Railway's usage API.
   */
  @Get()
  public overview(
    @Req() request: FastifyRequest,
    @Query("refresh") refresh?: string,
  ): Promise<BillingOverviewResponse> {
    requireCapability(request, "viewBilling");
    return this.billing.overview(refresh === "true");
  }
}

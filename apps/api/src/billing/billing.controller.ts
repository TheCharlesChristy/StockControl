import { Controller, Get, Inject, Query, Req } from "@nestjs/common";
import type { BillingAiResponse, BillingRailwayResponse } from "@stockcontrol/contracts";
import type { FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { requireCapability } from "../auth/request-context";
import type { BillingService } from "./billing.service";

/**
 * Both routes are read-only and neither can start an AI request: the AI half
 * comes from the usage ledger, the hosting half from Railway's usage API. They
 * are separate so the quick one is never held up by the slow one.
 */
@Controller("billing")
export class BillingController {
  public constructor(@Inject(API_TOKENS.billingService) private readonly billing: BillingService) {}

  @Get("ai")
  public ai(@Req() request: FastifyRequest): Promise<BillingAiResponse> {
    requireCapability(request, "viewBilling");
    return this.billing.ai();
  }

  @Get("railway")
  public railway(
    @Req() request: FastifyRequest,
    @Query("refresh") refresh?: string,
  ): Promise<BillingRailwayResponse> {
    requireCapability(request, "viewBilling");
    return this.billing.railway(refresh === "true");
  }
}

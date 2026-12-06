import { Controller, Get, Inject, Req } from "@nestjs/common";
import type { AiStatusResponse } from "@stockcontrol/contracts";
import type { FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { requireCapability } from "../auth/request-context";
import type { AiGateway } from "./ai-gateway";

@Controller("ai")
export class AiController {
  public constructor(@Inject(API_TOKENS.aiGateway) private readonly gateway: AiGateway) {}

  /** Free: reads configuration and the month's recorded spend, and calls nobody. */
  @Get("status")
  public async status(@Req() request: FastifyRequest): Promise<AiStatusResponse> {
    requireCapability(request, "useAi");
    return this.gateway.status();
  }
}

import { Body, Controller, Get, Inject, Param, Post, Put, Req } from "@nestjs/common";
import type {
  SetStocktakeCountResponse,
  StocktakeListResponse,
  StocktakeResponse,
  StocktakeUnderCountResponse,
} from "@stockcontrol/contracts";
import {
  isAdminRole,
  MAX_STOCKTAKE_POSTED_LINES,
  roleHasCapability,
  validationFailed,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { currentUser, requireCapability } from "../auth/request-context";
import {
  bodyOf,
  isUuid,
  optionalText,
  readBoundedArray,
  requireText,
  requireUuid,
  requireUuidParameter,
} from "../inventory/request-parsing";
import type { StocktakeService, StocktakeViewer } from "./stocktake.service";

function viewerOf(request: FastifyRequest): StocktakeViewer {
  const user = currentUser(request);

  return {
    userId: user.id,
    canManage: roleHasCapability(user.role, "manageStock"),
    isAdmin: isAdminRole(user.role),
  };
}

function itemIdsOf(body: Readonly<Record<string, unknown>>): readonly string[] {
  return readBoundedArray(body, "itemIds", MAX_STOCKTAKE_POSTED_LINES).map((value) => {
    if (!isUuid(value)) {
      throw new ApplicationFailureException(
        validationFailed({ itemIds: ["Choose from the list."] }),
      );
    }
    return value.toLowerCase();
  });
}

/*
 * Counting is open to an engineer on the van they drive and to the office
 * anywhere; everything that sees the ledger's figures or changes the ledger is
 * the office's. The service holds the per-van rule, because it needs the
 * database, and answers "not found" rather than "forbidden" for a count the
 * caller has no business knowing exists.
 */
@Controller()
export class StocktakeController {
  public constructor(
    @Inject(API_TOKENS.stocktakeService) private readonly stocktakes: StocktakeService,
  ) {}

  @Get("stocktakes")
  public async list(@Req() request: FastifyRequest): Promise<StocktakeListResponse> {
    requireCapability(request, "view");

    return { stocktakes: await this.stocktakes.list(viewerOf(request)) };
  }

  @Get("stocktakes/under-count")
  public async underCount(@Req() request: FastifyRequest): Promise<StocktakeUnderCountResponse> {
    requireCapability(request, "view");

    return { underCount: await this.stocktakes.underCount() };
  }

  @Get("stocktakes/:id")
  public async detail(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<StocktakeResponse> {
    requireCapability(request, "view");

    return {
      stocktake: await this.stocktakes.detail(requireUuidParameter(id, "count"), viewerOf(request)),
    };
  }

  @Post("stocktakes")
  public async start(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<StocktakeResponse> {
    requireCapability(request, "manageStock");
    const body = bodyOf(rawBody);

    return {
      stocktake: await this.stocktakes.start(
        requireUuid(body, "locationId", "a store or van to count"),
        viewerOf(request),
      ),
    };
  }

  @Put("stocktakes/:id/lines/:itemId")
  public async setCount(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Param("itemId") itemId: string,
    @Body() rawBody: unknown,
  ): Promise<SetStocktakeCountResponse> {
    requireCapability(request, "view");
    const body = bodyOf(rawBody);

    return this.stocktakes.setCount(
      requireUuidParameter(id, "count"),
      requireUuidParameter(itemId, "part"),
      requireText(body, "quantity", "how many there are"),
      viewerOf(request),
    );
  }

  @Post("stocktakes/:id/finish")
  public async finish(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<StocktakeResponse> {
    requireCapability(request, "view");

    return {
      stocktake: await this.stocktakes.finish(requireUuidParameter(id, "count"), viewerOf(request)),
    };
  }

  @Post("stocktakes/:id/recount")
  public async recount(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<StocktakeResponse> {
    requireCapability(request, "manageStock");

    return {
      stocktake: await this.stocktakes.requestRecount(
        requireUuidParameter(id, "count"),
        itemIdsOf(bodyOf(rawBody)),
        viewerOf(request),
      ),
    };
  }

  @Post("stocktakes/:id/post")
  public async post(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<StocktakeResponse> {
    requireCapability(request, "manageStock");
    const body = bodyOf(rawBody);

    return {
      stocktake: await this.stocktakes.post(
        requireUuidParameter(id, "count"),
        itemIdsOf(body),
        optionalText(body, "note"),
        viewerOf(request),
      ),
    };
  }

  @Post("stocktakes/:id/cancel")
  public async cancel(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<StocktakeResponse> {
    requireCapability(request, "manageStock");

    return {
      stocktake: await this.stocktakes.cancel(requireUuidParameter(id, "count"), viewerOf(request)),
    };
  }
}

import { Body, Controller, Get, Inject, Param, Patch, Post, Put, Req } from "@nestjs/common";
import type { VanListResponse, VanResponse, VanLevelInput } from "@stockcontrol/contracts";
import { MAX_VAN_LEVELS, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { canViewAllActivity, currentUser, requireCapability } from "../auth/request-context";
import {
  bodyOf,
  isUuid,
  optionalUuid,
  readBoolean,
  readBoundedArray,
  readText,
  requireText,
  requireUuidParameter,
} from "../inventory/request-parsing";
import type { VansService, VanViewer } from "./vans.service";

const MAX_DRIVERS = 20;

function viewerOf(request: FastifyRequest): VanViewer {
  return { userId: currentUser(request).id, seesEveryVan: canViewAllActivity(request) };
}

/** Reads a list of ids, refusing anything that is not one rather than passing it to a query. */
function idsOf(values: readonly unknown[], field: string): readonly string[] {
  return values.map((value) => {
    if (!isUuid(value)) {
      throw new ApplicationFailureException(
        validationFailed({ [field]: ["Choose from the list."] }),
      );
    }
    return value.toLowerCase();
  });
}

@Controller()
export class VansController {
  public constructor(@Inject(API_TOKENS.vansService) private readonly vans: VansService) {}

  /** An engineer gets the vans they drive; the office gets all of them. */
  @Get("vans")
  public async list(@Req() request: FastifyRequest): Promise<VanListResponse> {
    requireCapability(request, "view");

    return { vans: await this.vans.list(viewerOf(request)) };
  }

  @Get("vans/:id")
  public async detail(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<VanResponse> {
    requireCapability(request, "view");

    return { van: await this.vans.detail(requireUuidParameter(id, "van"), viewerOf(request)) };
  }

  @Post("vans")
  public async create(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<VanResponse> {
    requireCapability(request, "manageStock");
    const body = bodyOf(rawBody);

    return {
      van: await this.vans.create(
        {
          name: requireText(body, "name", "a name for the van"),
          copyLevelsFromVanId: optionalUuid(body, "copyLevelsFromVanId", "a van to copy from"),
        },
        viewerOf(request),
      ),
    };
  }

  @Patch("vans/:id")
  public async update(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<VanResponse> {
    requireCapability(request, "manageStock");
    const body = bodyOf(rawBody);
    const name = "name" in body ? readText(body, "name") : undefined;

    return {
      van: await this.vans.update(
        requireUuidParameter(id, "van"),
        { name, isActive: readBoolean(body, "isActive") },
        viewerOf(request),
      ),
    };
  }

  @Put("vans/:id/drivers")
  public async setDrivers(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<VanResponse> {
    const user = requireCapability(request, "manageStock");
    const body = bodyOf(rawBody);

    return {
      van: await this.vans.setDrivers(
        requireUuidParameter(id, "van"),
        idsOf(readBoundedArray(body, "userIds", MAX_DRIVERS), "userIds"),
        user.id,
        viewerOf(request),
      ),
    };
  }

  @Put("vans/:id/levels")
  public async setLevels(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<VanResponse> {
    requireCapability(request, "manageStock");
    const body = bodyOf(rawBody);
    const levels = readBoundedArray(body, "levels", MAX_VAN_LEVELS).map((entry): VanLevelInput => {
      const row = bodyOf(entry);
      const [itemId] = idsOf([row["itemId"]], "levels");

      return { itemId: itemId ?? "", level: typeof row["level"] === "string" ? row["level"] : "" };
    });

    return {
      van: await this.vans.setLevels(requireUuidParameter(id, "van"), levels, viewerOf(request)),
    };
  }
}

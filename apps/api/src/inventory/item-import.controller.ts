import { Body, Controller, Inject, Post, Req } from "@nestjs/common";
import type { ItemImportPreview, ItemImportResult } from "@stockcontrol/contracts";
import { validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { canViewAllActivity, requireCapability } from "../auth/request-context";
import type { ItemImportService } from "./item-import.service";
import { bodyOf } from "./request-parsing";

function csvOf(rawBody: unknown): string {
  const csv = bodyOf(rawBody).csv;

  if (typeof csv !== "string" || csv.trim().length === 0) {
    throw new ApplicationFailureException(validationFailed({ csv: ["Choose a file to import."] }));
  }

  return csv;
}

@Controller()
export class ItemImportController {
  public constructor(
    @Inject(API_TOKENS.itemImportService) private readonly imports: ItemImportService,
  ) {}

  /** Both capabilities, because a row can create an item and put stock behind it. */
  @Post("items/import/preview")
  public preview(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<ItemImportPreview> {
    requireCapability(request, "manageCatalogue");
    requireCapability(request, "manageStock");

    return this.imports.preview(csvOf(rawBody));
  }

  @Post("items/import")
  public importItems(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<ItemImportResult> {
    requireCapability(request, "manageCatalogue");
    const user = requireCapability(request, "manageStock");

    return this.imports.importItems(csvOf(rawBody), {
      actorUserId: user.id,
      scopeActivityToActor: !canViewAllActivity(request),
    });
  }
}

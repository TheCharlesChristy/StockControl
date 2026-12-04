import { Body, Controller, Get, Inject, Param, Post, Req } from "@nestjs/common";
import {
  MAX_AI_TEXT_CHARACTERS,
  validationFailed,
  type AiImageInput,
  type AiStatusResponse,
  type AskStockResponse,
  type DeliveryNoteScanResponse,
  type DuplicateFinderResponse,
  type ItemSuggestionResponse,
  type JobPartsResponse,
  type ReorderResponse,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { requireCapability } from "../auth/request-context";
import { bodyOf, readText } from "../inventory/request-parsing";
import type { AiGateway } from "./ai-gateway";
import type { AskStockService } from "./ask-stock.service";
import type { DeliveryNoteService } from "./delivery-note.service";
import type { ItemTidyService } from "./item-tidy.service";
import type { JobPartsService } from "./job-parts.service";
import type { ReorderService } from "./reorder.service";

/*
 * Every route here is a POST, and each is the whole of one button press. A GET
 * never reaches the provider, so a prefetching browser, a link preview or a
 * page refresh cannot spend anything. Each handler checks `useAi` and then the
 * capability the underlying work would need on its own, so the button grants
 * nobody anything they could not already do by hand.
 */

const readImages = (body: Readonly<Record<string, unknown>>): readonly AiImageInput[] => {
  const raw = body.images;
  if (!Array.isArray(raw)) return [];
  const images: AiImageInput[] = [];
  for (const entry of raw as unknown[]) {
    if (typeof entry !== "object" || entry === null) continue;
    const { mediaType, base64 } = entry as Record<string, unknown>;
    if ((mediaType === "image/jpeg" || mediaType === "image/png") && typeof base64 === "string") {
      images.push({ mediaType, base64 });
    }
  }
  return images;
};

const requireLongText = (
  body: Readonly<Record<string, unknown>>,
  field: string,
  label: string,
): string => {
  const text = readText(body, field);
  if (text.length === 0) {
    throw new ApplicationFailureException(validationFailed({ [field]: [`Enter ${label}.`] }));
  }
  if (text.length > MAX_AI_TEXT_CHARACTERS) {
    throw new ApplicationFailureException(
      validationFailed({
        [field]: [`Keep ${label} under ${String(MAX_AI_TEXT_CHARACTERS)} characters.`],
      }),
    );
  }
  return text;
};

@Controller("ai")
export class AiController {
  public constructor(
    @Inject(API_TOKENS.aiGateway) private readonly gateway: AiGateway,
    @Inject(API_TOKENS.deliveryNoteService) private readonly deliveryNotes: DeliveryNoteService,
    @Inject(API_TOKENS.jobPartsService) private readonly jobParts: JobPartsService,
    @Inject(API_TOKENS.reorderService) private readonly reorder: ReorderService,
    @Inject(API_TOKENS.askStockService) private readonly askStock: AskStockService,
    @Inject(API_TOKENS.itemTidyService) private readonly itemTidy: ItemTidyService,
  ) {}

  /** Free: reads configuration and the month's recorded spend, and calls nobody. */
  @Get("status")
  public async status(@Req() request: FastifyRequest): Promise<AiStatusResponse> {
    requireCapability(request, "useAi");
    return this.gateway.status();
  }

  @Post("delivery-note")
  public async deliveryNote(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<DeliveryNoteScanResponse> {
    requireCapability(request, "useAi");
    const user = requireCapability(request, "manageStock");
    return this.deliveryNotes.scan(user, readImages(bodyOf(rawBody)));
  }

  @Post("job-parts")
  public async jobPartsList(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<JobPartsResponse> {
    requireCapability(request, "useAi");
    const user = requireCapability(request, "manageJobs");
    return this.jobParts.suggest(
      user,
      requireLongText(bodyOf(rawBody), "description", "a description of the job"),
    );
  }

  @Post("reorder")
  public async reorderList(@Req() request: FastifyRequest): Promise<ReorderResponse> {
    requireCapability(request, "useAi");
    const user = requireCapability(request, "manageStock");
    return this.reorder.suggest(user);
  }

  @Post("ask")
  public async ask(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<AskStockResponse> {
    requireCapability(request, "useAi");
    const user = requireCapability(request, "view");
    return this.askStock.ask(user, requireLongText(bodyOf(rawBody), "question", "your question"));
  }

  @Post("items/:id/suggestion")
  public async suggestItem(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<ItemSuggestionResponse> {
    requireCapability(request, "useAi");
    const user = requireCapability(request, "manageCatalogue");
    return this.itemTidy.suggestForItem(user, id);
  }

  @Post("duplicates")
  public async duplicates(@Req() request: FastifyRequest): Promise<DuplicateFinderResponse> {
    requireCapability(request, "useAi");
    const user = requireCapability(request, "manageCatalogue");
    return this.itemTidy.findDuplicates(user);
  }
}

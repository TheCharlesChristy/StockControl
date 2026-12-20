import { Body, Controller, Get, Inject, Post, Put, Req } from "@nestjs/common";
import type {
  AlertKind,
  AlertListResponse,
  AlertPreferencesResponse,
} from "@stockcontrol/contracts";
import { alertKinds, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { currentUser, requireCapability } from "../auth/request-context";
import { bodyOf } from "../inventory/request-parsing";
import type { AlertsService } from "./alerts.service";

/** Everyone who is signed in has alerts, and only ever their own. */
@Controller("alerts")
export class AlertsController {
  public constructor(@Inject(API_TOKENS.alertsService) private readonly alerts: AlertsService) {}

  @Get()
  public list(@Req() request: FastifyRequest): Promise<AlertListResponse> {
    const user = requireCapability(request, "view");

    return this.alerts.list(user.id);
  }

  @Post("read")
  public async markRead(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<AlertListResponse> {
    const user = requireCapability(request, "view");
    const ids: unknown = bodyOf(rawBody)["ids"];

    if (ids !== undefined && (!Array.isArray(ids) || ids.some((id) => typeof id !== "string"))) {
      throw new ApplicationFailureException(validationFailed({ ids: ["Say which alerts."] }));
    }

    await this.alerts.markRead(user.id, ids as readonly string[] | undefined);

    return this.alerts.list(user.id);
  }

  @Get("preferences")
  public preferences(@Req() request: FastifyRequest): Promise<AlertPreferencesResponse> {
    requireCapability(request, "view");
    const user = currentUser(request);

    return this.alerts.preferences(user.id, user.role);
  }

  @Put("preferences")
  public async setPreferences(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<AlertPreferencesResponse> {
    requireCapability(request, "view");
    const user = currentUser(request);
    const entries: unknown = bodyOf(rawBody)["preferences"];

    if (!Array.isArray(entries)) {
      throw new ApplicationFailureException(
        validationFailed({ preferences: ["Say which alerts to change."] }),
      );
    }

    const changes = entries.map((entry: unknown) => {
      const { kind, enabled } = bodyOf(entry);

      if (!(alertKinds as readonly unknown[]).includes(kind) || typeof enabled !== "boolean") {
        throw new ApplicationFailureException(
          validationFailed({ preferences: ["Each change needs an alert and on or off."] }),
        );
      }

      return { kind: kind as AlertKind, enabled };
    });

    return this.alerts.setPreferences(user.id, user.role, changes);
  }
}

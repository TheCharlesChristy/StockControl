import { randomUUID } from "node:crypto";

import {
  capabilitiesForRole,
  roleHasCapability,
  idempotencyConflict,
  resourceUnavailable,
  type DashboardResponse,
  type ImageUploadRequest,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";

import type { CatalogueService } from "../../inventory/catalogue.service";
import { requireQuantity, type StockService } from "../../inventory/stock.service";
import type { DashboardService } from "../../dashboard/dashboard.service";
import type { JobsService } from "../../jobs/jobs.service";
import type { LocationsService } from "../../locations/locations.service";
import type { PhotosService } from "../../media/photos.service";
import { listOpenReservations } from "../../persistence/read-models";
import type { StockRequestsService } from "../../requests/requests.service";
import type { UsersService } from "../../users/users.service";
import type { CorrelationContext, StructuredLogger } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely, Transaction } from "kysely";

import type { McpActivityService } from "./mcp-activity.service";
import type { McpConfiguration } from "./mcp-configuration";
import {
  CONTRACT_VERSION,
  findToolSpec,
  mcpToolDefinitions,
  ToolValidationError,
  type McpToolDefinition,
  type ToolSpec,
} from "./mcp-tool-catalogue";
import { canonicalJson, safeJsonObject, safeString, sha256 } from "./mcp-utils";
import { McpAuditService, type McpCallHandle, type McpEffectLinkInput } from "./mcp-audit.service";
import { runReadTool, runWriteToolInTransaction } from "./mcp-tool-runner";
import type { McpRateLimiter } from "./mcp-rate-limiter";
import type { McpPrincipal, OAuthService } from "./oauth.service";

export { mcpToolDefinitions, ToolValidationError };
export type { McpToolDefinition };

export interface McpExecutionResponse {
  readonly value?: unknown;
  readonly error?: { readonly code: string; readonly message: string };
  readonly isError: boolean;
}

/**
 * Everything a tool can reach. Passing one object rather than a positional
 * list keeps a new tool's dependency from silently landing in the wrong
 * constructor slot.
 */
export interface McpToolServices {
  readonly database: Kysely<StockControlDatabase>;
  readonly audit: McpAuditService;
  readonly oauth: OAuthService;
  readonly configuration: McpConfiguration;
  readonly dashboard: DashboardService;
  readonly catalogue: CatalogueService;
  readonly stock: StockService;
  readonly jobs: JobsService;
  readonly requests: StockRequestsService;
  readonly locations: LocationsService;
  readonly users: UsersService;
  readonly photos: PhotosService;
  readonly mcpActivity: McpActivityService;
  readonly correlation: CorrelationContext;
  readonly logger: StructuredLogger;
  readonly rateLimiter?: McpRateLimiter | undefined;
}

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};

const asString = (value: unknown): string => value as string;
const asOptionalString = (value: unknown): string | undefined => value as string | undefined;
const asNumber = (value: unknown): number => value as number;

/** `undefined` leaves a field alone; `null` clears it. */
const optionalField = <T>(
  input: Readonly<Record<string, unknown>>,
  field: string,
): Readonly<Record<string, T>> =>
  Object.prototype.hasOwnProperty.call(input, field) && input[field] !== undefined
    ? ({ [field]: input[field] } as Readonly<Record<string, T>>)
    : {};

export class McpToolExecutor {
  private readonly activeCalls = new Set<string>();

  public constructor(private readonly services: McpToolServices) {}

  public tools(): readonly McpToolDefinition[] {
    return mcpToolDefinitions(this.services.configuration);
  }

  public isInFlight(callId: string): boolean {
    return this.activeCalls.has(callId);
  }

  public authenticate(request: FastifyRequest): Promise<McpPrincipal | null> {
    return this.principalFrom(request);
  }

  public async execute(
    request: FastifyRequest,
    toolName: string,
    rawArguments: unknown,
    clientRequestId: string | null,
  ): Promise<McpExecutionResponse> {
    const { audit, configuration, correlation, logger, rateLimiter } = this.services;
    const authorization = request.headers.authorization;
    if (typeof authorization !== "string" || !/^Bearer\s+\S+$/iu.test(authorization)) {
      return {
        error: {
          code: "mcp.authentication_required",
          message: "Authenticate with an OAuth bearer token.",
        },
        isError: true,
      };
    }
    const spec = findToolSpec(toolName);
    let projected: Readonly<Record<string, unknown>>;
    try {
      projected = spec?.project(rawArguments) ?? {};
    } catch {
      // A future projector must never be able to make an invocation vanish
      // before the immutable Received record exists.
      projected = safeJsonObject(rawArguments);
    }
    const handle = await audit.start({
      callId: randomUUID(),
      correlationId: correlation.normalize(request.headers["x-request-id"]),
      actorUserId: null,
      grantId: null,
      toolName: toolName.slice(0, 120),
      contractVersion: CONTRACT_VERSION,
      operation: spec?.operation ?? "read",
      arguments: projected,
      actionSummary: safeString(record(rawArguments)["actionSummary"]),
      clientRequestId: clientRequestId?.slice(0, 200) ?? null,
    });
    this.activeCalls.add(handle.callId);

    try {
      let principal: McpPrincipal | null;
      try {
        principal = await this.principalFrom(request);
      } catch (error: unknown) {
        const failure = audit.failureFrom(error);
        await audit.event(handle.callId, "Failed", {
          failureCode: failure.code,
          durationMs: Date.now() - handle.receivedAt.getTime(),
          resultSummary: { outcome: "failed" },
        });
        return {
          error: { code: failure.code, message: "Authentication could not be completed." },
          isError: true,
        };
      }
      if (principal === null) {
        return this.failure(
          handle,
          "Denied",
          "mcp.authentication_required",
          "Authenticate with an OAuth bearer token.",
        );
      }
      if (!configuration.enabled) {
        return this.failure(
          handle,
          "Denied",
          "mcp.disabled",
          "The MCP integration is not enabled.",
          principal,
        );
      }
      if (
        spec === undefined ||
        (spec.operation === "read" && !configuration.readToolsEnabled) ||
        (spec.operation === "write" && !configuration.writeToolsEnabled)
      ) {
        return this.failure(
          handle,
          "Denied",
          "mcp.tool_disabled",
          "That tool is not enabled.",
          principal,
        );
      }

      let argumentsValue: Readonly<Record<string, unknown>>;
      try {
        argumentsValue = spec.validate(rawArguments);
      } catch (error: unknown) {
        const message =
          error instanceof ToolValidationError
            ? error.message
            : "The tool arguments were not accepted.";
        return this.failure(handle, "Failed", "mcp.invalid_arguments", message, principal);
      }

      if (!this.authorised(principal, spec)) {
        return this.failure(
          handle,
          "Denied",
          "mcp.permission_denied",
          "Your current StockControl role or granted scope cannot use this tool.",
          principal,
        );
      }
      const rateLimit = rateLimiter?.check(principal.user.id, principal.grantId, spec.name);
      if (rateLimit !== undefined && !rateLimit.allowed) {
        return this.failure(
          handle,
          "Denied",
          "mcp.rate_limited",
          "This MCP connection is temporarily rate limited.",
          principal,
        );
      }
      try {
        await audit.event(handle.callId, "Authorised", {
          actorUserId: principal.user.id,
          grantId: principal.grantId,
        });
        const value =
          spec.operation === "write"
            ? await this.runWrite(spec.name, argumentsValue, principal, handle)
            : await this.runRead(spec.name, argumentsValue, principal);
        if (spec.operation === "read") {
          const summary = McpAuditService.resultSummary(value);
          await audit.event(handle.callId, "Succeeded", {
            ...summary,
            durationMs: Date.now() - handle.receivedAt.getTime(),
          });
        }
        logger.log({
          event: "mcp.tool.succeeded",
          tool: spec.name,
          operation: spec.operation,
          actorUserId: principal.user.id,
          durationMs: Date.now() - handle.receivedAt.getTime(),
        });
        return { value, isError: false };
      } catch (error: unknown) {
        const failure = audit.failureFrom(error);
        await audit.event(handle.callId, "Failed", {
          actorUserId: principal.user.id,
          grantId: principal.grantId,
          failureCode: failure.code,
          durationMs: Date.now() - handle.receivedAt.getTime(),
          resultSummary: { outcome: "failed" },
        });
        logger.warn({
          event: "mcp.tool.failed",
          tool: spec.name,
          failureCode: failure.code,
          actorUserId: principal.user.id,
        });
        return { error: { code: failure.code, message: failure.detail }, isError: true };
      }
    } finally {
      this.activeCalls.delete(handle.callId);
    }
  }

  private async principalFrom(request: FastifyRequest): Promise<McpPrincipal | null> {
    const header = request.headers.authorization;
    if (typeof header !== "string" || !/^Bearer\s+/iu.test(header)) {
      return null;
    }
    const token = header.replace(/^Bearer\s+/iu, "").trim();
    if (token.length === 0 || token.length > 512) return null;
    return this.services.oauth.resolveAccessToken(token);
  }

  private authorised(principal: McpPrincipal, spec: ToolSpec): boolean {
    return (
      spec.scopes.every((scope) => principal.scopes.includes(scope)) &&
      roleHasCapability(principal.user.role, spec.capability)
    );
  }

  private async runRead(
    name: string,
    input: Readonly<Record<string, unknown>>,
    principal: McpPrincipal,
  ): Promise<unknown> {
    if (name === "whoami") {
      return {
        userId: principal.user.id,
        username: principal.user.username,
        displayName: principal.user.displayName,
        role: principal.user.role,
        capabilities: [...capabilitiesForRole(principal.user.role)],
        scopes: [...principal.scopes],
        clientId: principal.clientId,
        contractVersion: CONTRACT_VERSION,
      };
    }
    if (name === "list_mcp_activity") {
      const seesEverything = roleHasCapability(principal.user.role, "viewAllActivity");
      void seesEverything;
      const page = await this.services.mcpActivity.list(
        { id: principal.user.id, role: principal.user.role },
        {
          ...(input["from"] === undefined ? {} : { from: asString(input["from"]) }),
          ...(input["to"] === undefined ? {} : { to: asString(input["to"]) }),
          ...(input["tool"] === undefined ? {} : { tool: asString(input["tool"]) }),
          ...(input["outcome"] === undefined
            ? {}
            : {
                outcome: input["outcome"] as
                  "Succeeded" | "Denied" | "Failed" | "Interrupted" | "Incomplete",
              }),
          ...(input["operation"] === undefined
            ? {}
            : { operation: input["operation"] as "read" | "write" }),
          limit: asNumber(input["limit"]),
          offset: asNumber(input["offset"]),
          // A caller's own connection can only ever see its own activity,
          // regardless of whether its StockControl role could otherwise see
          // everyone's — the tool's input schema carries no userId field,
          // and this overrides anything a client might still try to send.
          userId: principal.user.id,
        },
      );
      return { ...page, hasMore: page.offset + page.rows.length < page.total };
    }
    return runReadTool(this.services, name, input, {
      id: principal.user.id,
      role: principal.user.role,
    });
  }

  private async runWrite(
    name: string,
    input: Readonly<Record<string, unknown>>,
    principal: McpPrincipal,
    handle: McpCallHandle,
  ): Promise<Readonly<Record<string, unknown>>> {
    const { audit, database, photos } = this.services;
    const idempotencyKey = asString(input["idempotencyKey"]);
    const fingerprint = sha256(canonicalJson(input));
    /**
     * `delete_item_photo` deletes its DB row inside `tx` but must not touch
     * storage until `tx` has actually committed — see
     * `PhotosService.deleteItemPhotoInTransaction`. Only a fresh execution
     * (never an idempotent replay, whose deletion already happened on the
     * original call) sets this.
     */
    let deleteStorageObjectKey: string | undefined;
    const compact = await database.transaction().execute(async (tx) => {
      await audit.lockIdempotency(tx, principal.user.id, name, idempotencyKey);
      const prior = await audit.findReceipt(tx, principal.user.id, name, idempotencyKey);
      if (prior !== null) {
        if (prior.requestFingerprint !== fingerprint) {
          throw new ApplicationFailureException(
            idempotencyConflict({
              detail: "That idempotency key was already used with different arguments.",
            }),
          );
        }
        await audit.copyEffectLinks(tx, prior.callId, handle.callId);
        const summary = McpAuditService.resultSummary(prior.result);
        await audit.event(
          handle.callId,
          "Succeeded",
          { ...summary, durationMs: Date.now() - handle.receivedAt.getTime() },
          tx,
        );
        return prior.result;
      }

      const result = await this.executeWriteInTransaction(tx, name, input, principal);
      if (name === "delete_item_photo") {
        deleteStorageObjectKey = safeJsonObject(result)["objectKey"] as string | undefined;
      }
      const compact = McpAuditService.compactWriteResult(result);
      await audit.insertReceipt(tx, {
        actorUserId: principal.user.id,
        toolName: name,
        idempotencyKey,
        requestFingerprint: fingerprint,
        callId: handle.callId,
        result: compact,
      });
      await audit.linkEffects(tx, handle.callId, effectsFor(result));
      const summary = McpAuditService.resultSummary(compact);
      await audit.event(
        handle.callId,
        "Succeeded",
        { ...summary, durationMs: Date.now() - handle.receivedAt.getTime() },
        tx,
      );
      return compact;
    });
    if (deleteStorageObjectKey !== undefined) {
      await photos.deleteStoredObject(deleteStorageObjectKey);
    }
    return compact;
  }

  private executeWriteInTransaction(
    tx: Transaction<StockControlDatabase>,
    name: string,
    input: Readonly<Record<string, unknown>>,
    principal: McpPrincipal,
  ): Promise<unknown> {
    return runWriteToolInTransaction(this.services, tx, name, input, {
      id: principal.user.id,
      role: principal.user.role,
    });
  }

  private async failure(
    handle: McpCallHandle,
    event: "Denied" | "Failed",
    code: string,
    message: string,
    principal: McpPrincipal | null = null,
  ): Promise<McpExecutionResponse> {
    await this.services.audit.event(handle.callId, event, {
      actorUserId: principal?.user.id ?? null,
      grantId: principal?.grantId ?? null,
      failureCode: code,
      durationMs: Date.now() - handle.receivedAt.getTime(),
      resultSummary: { outcome: event.toLowerCase() },
    });
    this.activeCalls.delete(handle.callId);
    return { error: { code, message }, isError: true };
  }
}

const effectsFor = (value: unknown): readonly McpEffectLinkInput[] => {
  const safe = safeJsonObject(value);
  const effects: McpEffectLinkInput[] = [];
  const add = (type: McpEffectLinkInput["type"], candidate: unknown): void => {
    if (typeof candidate === "string" && /^[0-9a-f-]{20,80}$/iu.test(candidate)) {
      effects.push({ type, id: candidate });
    }
  };
  add("transaction", safe["transactionId"]);
  add("reservation", safe["reservationId"]);
  add("request", safe["requestId"]);
  add("job", safe["jobId"]);
  add("item", safe["itemId"]);
  add("location", safe["locationId"]);
  add("map", safe["mapId"]);
  add("user", safe["userId"]);
  add("photo", safe["photoId"]);
  const nestedItem = safe["item"];
  if (typeof nestedItem === "object" && nestedItem !== null && !Array.isArray(nestedItem)) {
    add("item", (nestedItem as Readonly<Record<string, unknown>>)["id"]);
  }
  return effects;
};

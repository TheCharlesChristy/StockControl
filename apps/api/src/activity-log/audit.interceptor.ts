import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { tap, type Observable } from "rxjs";

import { sessionOf } from "../auth/request-context";
import type { ActivityRecorder } from "./activity-recorder";
import { describeRoute } from "./audit-describe";
import { deviceLabelFrom } from "./device-label";

/**
 * Records every change somebody makes, at the one place every request passes
 * through, so a new route is covered without anybody remembering to cover it.
 * That is the same reasoning as default-closed authentication.
 *
 * It runs only after a handler succeeded, so a refused or failed request is
 * not logged as something that happened. The write is not awaited: the person
 * is not made to wait for the note about what they just did.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  public constructor(private readonly recorder: ActivityRecorder) {}

  public intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle();

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const session = sessionOf(request);
    if (session === undefined) return next.handle();

    return next.handle().pipe(
      tap({
        next: () => {
          const body: unknown = request.body;
          const bodyKeys = new Map<string, unknown>(
            typeof body === "object" && body !== null && !Array.isArray(body)
              ? Object.entries(body)
              : [],
          );
          const description = describeRoute({
            method: request.method,
            template: request.routeOptions.url ?? "",
            params:
              typeof request.params === "object" && request.params !== null
                ? (request.params as Record<string, unknown>)
                : {},
            bodyKeys,
          });

          if (description === null) return;

          void this.recorder.recordAudit({
            actorUserId: session.user.id,
            ...description,
            deviceLabel: deviceLabelFrom(request.headers["user-agent"]),
          });
        },
      }),
    );
  }
}

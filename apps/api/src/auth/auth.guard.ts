import type { CanActivate, ExecutionContext } from "@nestjs/common";
import type { Reflector } from "@nestjs/core";
import { authenticationRequired, permissionDenied } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";

import { attachSession } from "./request-context";
import { SECURE_SESSION_COOKIE, SESSION_COOKIE, type SessionService } from "./session-service";

export const PUBLIC_ROUTE = "stockcontrol:public-route";
export const PASSWORD_CHANGE_ROUTE = "stockcontrol:password-change-route";

/**
 * The cookie plugin populates `cookies`, but a unit test may build a request
 * without it, so this reads defensively rather than trusting the augmented type.
 */
interface MaybeCookies {
  readonly cookies?: Readonly<Record<string, string | undefined>> | undefined;
}

/**
 * Prefers the host-locked cookie and falls back to the plain name, so a
 * deployment that starts issuing `__Host-` cookies does not sign out everyone
 * holding a session issued under the old name.
 */
export function readSessionCookie(request: FastifyRequest): string | undefined {
  const { cookies } = request as unknown as MaybeCookies;

  return cookies?.[SECURE_SESSION_COOKIE] ?? cookies?.[SESSION_COOKIE];
}

/**
 * Authenticates every request unless the handler is explicitly marked public.
 * Defaulting to closed means a new route is protected before anyone remembers
 * to protect it.
 */
export class AuthenticationGuard implements CanActivate {
  public constructor(
    private readonly sessions: SessionService,
    private readonly reflector: Reflector,
  ) {}

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== "http") {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const sessionId = readSessionCookie(request);

    if (sessionId !== undefined) {
      const session = await this.sessions.resolve(sessionId);

      if (session !== null) {
        attachSession(request, session);

        /*
         * An Admin-set temporary password is known to the person who set it,
         * so the change step is part of the security model, not a courtesy of
         * the browser. Until it is done the session may do one thing: change
         * the password. Without this the web app's redirect was the only gate,
         * and anyone calling the API directly could skip it.
         */
        if (isPublic !== true && session.user.mustChangePassword) {
          const allowed = this.reflector.getAllAndOverride<boolean>(PASSWORD_CHANGE_ROUTE, [
            context.getHandler(),
            context.getClass(),
          ]);
          if (allowed !== true) {
            throw new ApplicationFailureException(
              permissionDenied({ detail: "Choose a new password before you carry on." }),
            );
          }
        }
        return true;
      }
    }

    if (isPublic === true) {
      return true;
    }

    throw new ApplicationFailureException(
      authenticationRequired({ detail: "Sign in to continue." }),
    );
  }
}

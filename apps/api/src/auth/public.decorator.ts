import { SetMetadata } from "@nestjs/common";

import { PASSWORD_CHANGE_ROUTE, PUBLIC_ROUTE } from "./auth.guard";

export const ORIGIN_EXEMPT_ROUTE = "stockcontrol:origin-exempt-route";

/**
 * Opts a route out of the global authentication guard. Every use is a
 * deliberate decision to expose something unauthenticated, so it should be
 * obvious in review: today that is sign-in, sign-out, the session probe and the
 * health endpoints an operator or load balancer needs before signing in.
 */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(PUBLIC_ROUTE, true);

/**
 * Marks a protocol endpoint that does not use the application's normal
 * same-origin CSRF model. Each use must enforce its own protection, such as
 * OAuth's authenticated session plus a short-lived, single-use request handle.
 * This is intentionally separate from `Public`: a public browser route still
 * remains behind the origin guard.
 */
export const OriginExempt = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ORIGIN_EXEMPT_ROUTE, true);

/**
 * Lets a session that still has to choose a new password reach this route.
 * Only the password change itself should carry it.
 */
export const AllowDuringPasswordChange = (): MethodDecorator & ClassDecorator =>
  SetMetadata(PASSWORD_CHANGE_ROUTE, true);

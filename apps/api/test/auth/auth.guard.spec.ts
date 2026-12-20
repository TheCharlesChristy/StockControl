import type { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";
import { describe, expect, it, vi } from "vitest";

import {
  AuthenticationGuard,
  PASSWORD_CHANGE_ROUTE,
  PUBLIC_ROUTE,
} from "../../src/auth/auth.guard";
import type { SessionService } from "../../src/auth/session-service";

const handler = (): void => undefined;
class Controller {}

const sessionFor = (mustChangePassword: boolean): unknown => ({
  user: {
    id: "u1",
    username: "sam",
    email: null,
    displayName: "Sam",
    role: "Engineer",
    profilePhotoUrl: null,
    mustChangePassword,
  },
  issuedAt: "2026-12-06T09:00:00.000Z",
  expiresAt: "2026-12-06T21:00:00.000Z",
});

const run = async (
  mustChangePassword: boolean,
  metadata: Record<string, boolean>,
): Promise<boolean> => {
  const reflector = new Reflector();
  vi.spyOn(reflector, "getAllAndOverride").mockImplementation(
    (key: unknown) => metadata[String(key)],
  );
  const sessions = {
    resolve: vi.fn().mockResolvedValue(sessionFor(mustChangePassword)),
  } as unknown as SessionService;
  const request = { cookies: { "stockcontrol.session": "token" } } as unknown as FastifyRequest;
  const context = {
    getType: () => "http",
    getHandler: () => handler,
    getClass: () => Controller,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;

  return new AuthenticationGuard(sessions, reflector).canActivate(context);
};

describe("the authentication guard and a temporary password", () => {
  // Failure mode: "must change password" was only a browser redirect, so a
  // person holding an Admin-set password could use the whole API without ever
  // changing it.
  it("refuses a session that still has to change its password on any other route", async () => {
    await expect(run(true, {})).rejects.toBeInstanceOf(ApplicationFailureException);
  });

  it("lets that session reach the password change itself", async () => {
    await expect(run(true, { [PASSWORD_CHANGE_ROUTE]: true })).resolves.toBe(true);
  });

  it("does not hold up a session that has already chosen its password", async () => {
    await expect(run(false, {})).resolves.toBe(true);
  });

  it("leaves public routes alone, such as signing out", async () => {
    await expect(run(true, { [PUBLIC_ROUTE]: true })).resolves.toBe(true);
  });
});

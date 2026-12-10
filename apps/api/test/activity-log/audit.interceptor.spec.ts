import type { CallHandler, ExecutionContext } from "@nestjs/common";
import { firstValueFrom, of, throwError } from "rxjs";
import { describe, expect, it, vi } from "vitest";

import type { ActivityRecorder } from "../../src/activity-log/activity-recorder";
import { AuditInterceptor } from "../../src/activity-log/audit.interceptor";
import { attachSession } from "../../src/auth/request-context";

const session = {
  user: {
    id: "user-1",
    username: "sam",
    email: null,
    displayName: "Sam Field",
    role: "Admin" as const,
    profilePhotoUrl: null,
    mustChangePassword: false,
  },
  issuedAt: "2026-12-09T09:00:00.000Z",
  expiresAt: "2026-12-09T21:00:00.000Z",
};

interface Harness {
  readonly interceptor: AuditInterceptor;
  readonly context: ExecutionContext;
  readonly recordAudit: ReturnType<typeof vi.fn>;
}

const setup = (signedIn = true, body: unknown = { role: "Office" }): Harness => {
  const recordAudit = vi.fn(() => Promise.resolve());
  const interceptor = new AuditInterceptor({ recordAudit } as unknown as ActivityRecorder);
  const request = {
    method: "PATCH",
    routeOptions: { url: "/api/v1/users/:id" },
    params: { id: "7d3c9f0e-1b2a-4c5d-8e6f-0a1b2c3d4e5f" },
    headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/126.0 Safari/537.36" },
    body,
  };
  if (signedIn) attachSession(request as never, session);
  const context = {
    getType: () => "http",
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { interceptor, context, recordAudit };
};

describe("the audit interceptor", () => {
  it("records who changed what, from which device, once the handler has succeeded", async () => {
    const { interceptor, context, recordAudit } = setup();

    await firstValueFrom(
      interceptor.intercept(context, { handle: () => of("done") } as CallHandler),
    );

    expect(recordAudit).toHaveBeenCalledWith({
      actorUserId: "user-1",
      area: "users",
      action: "RoleChanged",
      summary: "Changed a role",
      recordId: "7d3c9f0e-1b2a-4c5d-8e6f-0a1b2c3d4e5f",
      deviceLabel: "Chrome on Windows",
    });
  });

  /* A request that failed did not happen, and the record must not say it did. */
  it("records nothing when the handler fails", async () => {
    const { interceptor, context, recordAudit } = setup();

    await expect(
      firstValueFrom(
        interceptor.intercept(context, {
          handle: () => throwError(() => new Error("refused")),
        } as CallHandler),
      ),
    ).rejects.toThrow("refused");
    expect(recordAudit).not.toHaveBeenCalled();
  });

  it("records nothing for somebody who is not signed in", async () => {
    const { interceptor, context, recordAudit } = setup(false);

    await firstValueFrom(
      interceptor.intercept(context, { handle: () => of("done") } as CallHandler),
    );

    expect(recordAudit).not.toHaveBeenCalled();
  });

  it("copes with a request that carried no body", async () => {
    const { interceptor, context, recordAudit } = setup(true, null);

    await firstValueFrom(
      interceptor.intercept(context, { handle: () => of("done") } as CallHandler),
    );

    expect(recordAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "Changed" }));
  });
});

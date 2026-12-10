import { describe, expect, it } from "vitest";

import { describeRoute } from "../../src/activity-log/audit-describe";

const ID = "7d3c9f0e-1b2a-4c5d-8e6f-0a1b2c3d4e5f";
const none = new Map<string, unknown>();

describe("describing a change from the route that ran", () => {
  it("tells a role change from an ordinary edit, without keeping the new role", () => {
    const change = describeRoute({
      method: "PATCH",
      template: "/api/v1/users/:id",
      params: { id: ID },
      bodyKeys: new Map([["role", "Admin"]]),
    });

    expect(change).toEqual({
      area: "users",
      action: "RoleChanged",
      summary: "Changed a role",
      recordId: ID,
    });
    expect(
      describeRoute({
        method: "PATCH",
        template: "/api/v1/users/:id",
        params: { id: ID },
        bodyKeys: new Map([["displayName", "Sam"]]),
      })?.action,
    ).toBe("Changed");
  });

  it("says whether an account was turned off or on", () => {
    const describeActive = (isActive: boolean): string | undefined =>
      describeRoute({
        method: "PATCH",
        template: "/api/v1/users/:id",
        params: { id: ID },
        bodyKeys: new Map([["isActive", isActive]]),
      })?.summary;

    expect(describeActive(false)).toBe("Turned off an account");
    expect(describeActive(true)).toBe("Turned on an account");
  });

  it("records adding, resetting and deleting accounts", () => {
    const run = (method: string, template: string): string | undefined =>
      describeRoute({ method, template, params: {}, bodyKeys: none })?.summary;

    expect(run("POST", "/api/v1/users")).toBe("Added a user");
    expect(run("POST", "/api/v1/users/:id/password")).toBe("Reset a password");
    expect(run("DELETE", "/api/v1/users/:id")).toBe("Deleted an account");
  });

  it("writes a plain line for any other route, from its shape alone", () => {
    expect(
      describeRoute({ method: "POST", template: "/api/v1/jobs", params: {}, bodyKeys: none })
        ?.summary,
    ).toBe("Added a record in jobs");
    expect(
      describeRoute({
        method: "POST",
        template: "/api/v1/jobs/:id/close",
        params: { id: ID },
        bodyKeys: none,
      })?.summary,
    ).toBe("Jobs: close");
    expect(
      describeRoute({
        method: "DELETE",
        template: "/api/v1/purchase-orders/:id",
        params: { id: ID },
        bodyKeys: none,
      })?.summary,
    ).toBe("Removed a record in purchase orders");
  });

  it("records a copy of somebody's data leaving, though nothing changed", () => {
    expect(
      describeRoute({
        method: "GET",
        template: "/api/v1/users/:id/personal-data",
        params: { id: ID },
        bodyKeys: none,
      }),
    ).toMatchObject({ action: "Exported", summary: "Exported a person's data" });
    expect(
      describeRoute({
        method: "GET",
        template: "/api/v1/reports/stock-csv",
        params: {},
        bodyKeys: none,
      })?.action,
    ).toBe("Exported");
  });

  /*
   * Looking at a page is not a change. Recording every read would be ten times
   * the volume and would turn an audit trail into a record of what each person
   * looked at, which is a different and much heavier kind of monitoring.
   */
  it("does not record reads", () => {
    expect(
      describeRoute({ method: "GET", template: "/api/v1/items", params: {}, bodyKeys: none }),
    ).toBeNull();
  });

  it.each(["auth/sign-in", "assistant/messages", "alerts/read", "ai/identify", "mcp"])(
    "leaves %s to the record that already says more about it",
    (path) => {
      expect(
        describeRoute({ method: "POST", template: `/api/v1/${path}`, params: {}, bodyKeys: none }),
      ).toBeNull();
    },
  );

  it("ignores a parameter that is not a record id", () => {
    expect(
      describeRoute({
        method: "PATCH",
        template: "/api/v1/items/:id",
        params: { id: "not-a-uuid" },
        bodyKeys: none,
      })?.recordId,
    ).toBeNull();
  });
});

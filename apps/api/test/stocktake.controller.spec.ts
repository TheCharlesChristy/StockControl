import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";
import { describe, expect, it } from "vitest";

import { attachSession } from "../src/auth/request-context";
import { StocktakeController } from "../src/stocktake/stocktake.controller";
import type { StocktakeService, StocktakeViewer } from "../src/stocktake/stocktake.service";

const requestFor = (role: "Admin" | "Engineer" | "Office"): FastifyRequest => {
  const request = {} as FastifyRequest;

  attachSession(request, {
    user: {
      id: `${role}-1`,
      username: role.toLowerCase(),
      email: null,
      displayName: `${role} person`,
      role,
      profilePhotoUrl: null,
      mustChangePassword: false,
    },
    issuedAt: "2026-12-08T09:00:00.000Z",
    expiresAt: "2026-12-08T21:00:00.000Z",
  });

  return request;
};

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/*
 * What the database does is proved in stocktake.db.spec.ts. A controller owns
 * three things, and these check them: which role may call what, that nothing
 * malformed reaches a query, and who the service is told is asking, because
 * the rule that stops a counter posting their own count depends on it.
 */
const fakeService = (): { readonly service: StocktakeService; readonly calls: unknown[][] } => {
  const calls: unknown[][] = [];
  const service = new Proxy(
    {},
    {
      get:
        (_target, property) =>
        (...args: unknown[]): Promise<unknown> => {
          calls.push([String(property), ...args]);
          return Promise.resolve([]);
        },
    },
  ) as unknown as StocktakeService;

  return { service, calls };
};

describe("stock count routes", () => {
  it("lets an engineer count and finish but not start, send back, post or cancel", async () => {
    const { service } = fakeService();
    const controller = new StocktakeController(service);
    const engineer = requestFor("Engineer");

    await expect(controller.list(engineer)).resolves.toBeDefined();
    await expect(
      controller.setCount(engineer, uuid(1), uuid(2), { quantity: "3" }),
    ).resolves.toBeDefined();
    await expect(controller.finish(engineer, uuid(1))).resolves.toBeDefined();

    await expect(controller.start(engineer, { locationId: uuid(3) })).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    await expect(
      controller.recount(engineer, uuid(1), { itemIds: [uuid(2)] }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
    await expect(controller.post(engineer, uuid(1), { itemIds: [uuid(2)] })).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    await expect(controller.cancel(engineer, uuid(1))).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
  });

  it("tells the service whether the caller may manage stock and whether they are an Admin", async () => {
    const { service, calls } = fakeService();
    const controller = new StocktakeController(service);

    await controller.list(requestFor("Engineer"));
    await controller.list(requestFor("Office"));
    await controller.list(requestFor("Admin"));

    const viewers = calls.map((call) => call[1] as StocktakeViewer);
    expect(viewers).toEqual([
      { userId: "Engineer-1", canManage: false, isAdmin: false },
      { userId: "Office-1", canManage: true, isAdmin: false },
      { userId: "Admin-1", canManage: true, isAdmin: true },
    ]);
  });

  it("refuses an id that is not an id before it reaches a query", async () => {
    const { service, calls } = fakeService();
    const controller = new StocktakeController(service);
    const office = requestFor("Office");

    await expect(controller.detail(office, "not-an-id")).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    await expect(
      controller.setCount(office, uuid(1), "'; drop table items; --", { quantity: "1" }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
    await expect(controller.start(office, { locationId: "elsewhere" })).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    expect(calls).toEqual([]);
  });

  it("refuses a list of parts that holds anything but ids, or is far too long", async () => {
    const { service, calls } = fakeService();
    const controller = new StocktakeController(service);
    const office = requestFor("Office");

    await expect(
      controller.post(office, uuid(1), { itemIds: [uuid(2), "oops"] }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
    await expect(
      controller.recount(office, uuid(1), {
        itemIds: Array.from({ length: 1_001 }, () => uuid(2)),
      }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
    expect(calls).toEqual([]);
  });

  it("passes the ids, a trimmed note and the quantity on exactly as given", async () => {
    const { service, calls } = fakeService();
    const controller = new StocktakeController(service);
    const office = requestFor("Office");

    await controller.post(office, uuid(1), {
      itemIds: [uuid(2).toUpperCase()],
      note: "  Year end ",
    });
    await controller.setCount(office, uuid(1), uuid(2), { quantity: " 2.5 " });
    await controller.post(office, uuid(1), { itemIds: [] });

    expect(calls[0]?.slice(0, 4)).toEqual(["post", uuid(1), [uuid(2)], "Year end"]);
    expect(calls[1]?.slice(0, 4)).toEqual(["setCount", uuid(1), uuid(2), "2.5"]);
    expect(calls[2]?.[3]).toBeNull();
  });

  it("reads who is under count and the whole detail for anyone who may view", async () => {
    const { service, calls } = fakeService();
    const controller = new StocktakeController(service);
    const engineer = requestFor("Engineer");

    await controller.underCount(engineer);
    await controller.detail(engineer, uuid(1));
    await controller.start(requestFor("Office"), { locationId: uuid(3) });

    expect(calls.map((call) => call[0])).toEqual(["underCount", "detail", "start"]);
  });
});

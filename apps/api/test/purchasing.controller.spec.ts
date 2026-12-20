import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";
import { describe, expect, it, vi } from "vitest";

import { attachSession } from "../src/auth/request-context";
import { PurchasingController } from "../src/purchasing/purchasing.controller";
import type { PurchasingService } from "../src/purchasing/purchasing.service";
import { ReportsController } from "../src/reports/reports.controller";
import type { ReportsService } from "../src/reports/reports.service";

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
 * The queries are proved against PostgreSQL in purchasing.db.spec.ts. What is
 * checked here is the thing a controller owns: that a body is read as untrusted
 * input, that the right capability is demanded, and that nothing malformed gets
 * as far as a query.
 */
const fakeService = (): { readonly service: PurchasingService; readonly calls: unknown[][] } => {
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]): Promise<unknown> => {
      calls.push([name, ...args]);
      return Promise.resolve([]);
    };
  const service = new Proxy(
    {},
    { get: (_target, property) => record(String(property)) },
  ) as unknown as PurchasingService;

  return { service, calls };
};

describe("purchasing routes", () => {
  it("refuses an engineer on every route", async () => {
    const { service } = fakeService();
    const controller = new PurchasingController(service);
    const engineer = requestFor("Engineer");

    await expect(controller.listSuppliers(engineer)).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    expect(() => controller.suggestions(engineer)).toThrow(ApplicationFailureException);
    await expect(controller.order(engineer, uuid(1))).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    await expect(controller.markSent(engineer, uuid(1))).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
  });

  it("reads each order line as untrusted input and refuses a pack that is not an id", async () => {
    const { service, calls } = fakeService();
    const controller = new PurchasingController(service);
    const office = requestFor("Office");

    await controller.createOrder(office, {
      supplierId: uuid(1),
      note: "  Deliver to the yard ",
      lines: [
        { packId: uuid(2).toUpperCase(), packs: "2", packPrice: "37.2" },
        { packId: uuid(3), packs: 5 },
      ],
    });
    expect(calls.at(-1)).toEqual([
      "createOrder",
      {
        supplierId: uuid(1),
        note: "Deliver to the yard",
        lines: [
          { packId: uuid(2), packs: "2", packPrice: "37.2" },
          { packId: uuid(3), packs: "" },
        ],
      },
      "Office-1",
    ]);

    await expect(
      controller.createOrder(office, {
        supplierId: uuid(1),
        lines: [{ packId: "x'; drop table items;--", packs: "1" }],
      }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
    await expect(controller.createOrder(office, { lines: [] })).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
  });

  it("limits how many orders and lines one request may carry", async () => {
    const { service } = fakeService();
    const controller = new PurchasingController(service);
    const office = requestFor("Office");
    const lines = Array.from({ length: 201 }, (_, index) => ({
      packId: uuid(index + 1),
      packs: "1",
    }));

    await expect(
      controller.createOrder(office, { supplierId: uuid(1), lines }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
    await expect(
      controller.createOrders(office, {
        orders: Array.from({ length: 51 }, () => ({ supplierId: uuid(1), lines: [] })),
      }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
  });

  it("treats a blank price as clearing it, and passes through only what was sent", async () => {
    const { service, calls } = fakeService();
    const controller = new PurchasingController(service);
    const office = requestFor("Office");

    await controller.addPack(office, uuid(1), uuid(2), { packPrice: "  ", name: "Bag" });
    expect(calls.at(-1)).toEqual(["addPack", uuid(1), uuid(2), { name: "Bag", packPrice: null }]);

    await controller.updatePack(office, uuid(1), uuid(4), {
      packSize: "10",
      supplierReference: "",
    });
    expect(calls.at(-1)).toEqual([
      "updatePack",
      uuid(1),
      uuid(4),
      { packSize: "10", supplierReference: null },
    ]);

    await controller.updateOrder(office, uuid(3), { expectedOn: "2026-12-10" });
    expect(calls.at(-1)).toEqual(["updateOrder", uuid(3), { expectedOn: "2026-12-10" }]);

    await controller.updateSupplier(office, uuid(1), { name: "City", email: "", isActive: false });
    expect(calls.at(-1)).toEqual([
      "updateSupplier",
      uuid(1),
      { name: "City", email: null, isActive: false },
    ]);
  });

  it("refuses a status that is not one of the five, and an id that is not an id", async () => {
    const { service } = fakeService();
    const controller = new PurchasingController(service);
    const office = requestFor("Office");

    await expect(controller.listOrders(office, "Lost")).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    await expect(controller.listOrders(office, "Sent", "not-an-id")).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    await expect(controller.order(office, "../../etc")).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
  });

  /* `?status=Sent&status=Sent` reaches a handler as an array; CodeQL flagged the reports route for trusting it as text. */
  it("refuses a query value that was sent twice", async () => {
    const { service } = fakeService();
    const controller = new PurchasingController(service);

    await expect(
      controller.listOrders(requestFor("Office"), ["Sent", "Draft"]),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
  });

  it("needs both purchasing and stock rights to receive a delivery", async () => {
    const { service, calls } = fakeService();
    const controller = new PurchasingController(service);

    await controller.receive(requestFor("Office"), uuid(1), {
      locationId: uuid(2),
      lines: [{ lineId: uuid(3).toUpperCase(), quantity: "4", price: " " }],
    });
    expect(calls.at(-1)).toEqual([
      "receive",
      uuid(1),
      { locationId: uuid(2), lines: [{ lineId: uuid(3), quantity: "4", price: null }] },
      { userId: "Office-1" },
    ]);
    await expect(
      controller.receive(requestFor("Office"), uuid(1), {
        locationId: uuid(2),
        lines: [{ lineId: "not-an-id", quantity: "4" }],
      }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
    await expect(
      controller.receive(requestFor("Engineer"), uuid(1), { locationId: uuid(2), lines: [] }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
  });

  it("covers the remaining routes by passing the right arguments through", async () => {
    const { service, calls } = fakeService();
    const controller = new PurchasingController(service);
    const office = requestFor("Office");

    await controller.supplier(office, uuid(1));
    await controller.createSupplier(office, { name: "City Plumbing", phone: "0161" });
    await controller.removePack(office, uuid(1), uuid(2));
    await controller.cancel(office, uuid(3));
    await controller.listOrders(office, "Draft", uuid(1));
    await controller.createOrders(office, {
      orders: [{ supplierId: uuid(1), lines: [{ packId: uuid(2), packs: "1" }] }],
    });

    expect(calls.map((call) => call[0])).toEqual([
      "supplierDetail",
      "createSupplier",
      "removePack",
      "cancel",
      "listOrders",
      "createOrders",
    ]);
  });
});

describe("report routes", () => {
  const fakeReports = (): { readonly service: ReportsService; readonly calls: unknown[][] } => {
    const calls: unknown[][] = [];
    const service = {
      run: (...args: unknown[]) => {
        calls.push(args);
        return Promise.resolve({ id: args[0] });
      },
    } as unknown as ReportsService;

    return { service, calls };
  };

  it("refuses an engineer the list and every report", async () => {
    const controller = new ReportsController(fakeReports().service);
    const engineer = requestFor("Engineer");

    expect(() => controller.list(engineer)).toThrow(ApplicationFailureException);
    await expect(controller.run(engineer, "usage")).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
  });

  it("lists the six reports and runs one with only the filters that were sent", async () => {
    const { service, calls } = fakeReports();
    const controller = new ReportsController(service);
    const office = requestFor("Office");

    expect(controller.list(office).reports).toHaveLength(6);
    await controller.run(office, "usage", "2026-10-01", "2026-10-31");
    expect(calls.at(-1)).toEqual(["usage", { from: "2026-10-01", to: "2026-10-31" }, "Office-1"]);
    await controller.run(office, "stock-value", undefined, undefined, uuid(5));
    expect(calls.at(-1)).toEqual(["stock-value", { locationId: uuid(5) }, "Office-1"]);
    await controller.run(office, "stock-value", undefined, undefined, "");
    expect(calls.at(-1)).toEqual(["stock-value", {}, "Office-1"]);
  });

  it("answers an unknown report as not found, and refuses a malformed date or location", async () => {
    const controller = new ReportsController(fakeReports().service);
    const office = requestFor("Office");

    await expect(controller.run(office, "payroll")).rejects.toMatchObject({
      failure: expect.objectContaining({ kind: "ResourceUnavailable" }),
    });
    await expect(controller.run(office, "usage", "2026-10-01T00:00:00Z")).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    await expect(
      controller.run(office, "stock-value", undefined, undefined, "not-an-id"),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
    await expect(
      controller.run(office, "usage", ["2026-10-01", "2026-10-02"]),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
  });
});

void vi;

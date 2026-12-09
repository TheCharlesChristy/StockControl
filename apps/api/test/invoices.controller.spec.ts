import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";
import { describe, expect, it } from "vitest";

import { attachSession } from "../src/auth/request-context";
import { InvoicesController } from "../src/purchasing/invoices.controller";
import type { InvoicesService } from "../src/purchasing/invoices.service";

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
    issuedAt: "2026-12-09T09:00:00.000Z",
    expiresAt: "2026-12-09T21:00:00.000Z",
  });
  return request;
};

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/*
 * What the database does is proved in invoices.db.spec.ts. These check what a
 * controller owns: that prices and what the business owes stay with Office and
 * Admin, that nothing malformed reaches a query, and that only the Read route
 * is wired to the paid call.
 */
const fakeService = (): { readonly service: InvoicesService; readonly calls: unknown[][] } => {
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
  ) as unknown as InvoicesService;
  return { service, calls };
};

describe("supplier invoice routes", () => {
  it("keeps every route away from an engineer", async () => {
    const { service, calls } = fakeService();
    const controller = new InvoicesController(service);
    const engineer = requestFor("Engineer");
    const upload = {
      originalFileName: "a.pdf",
      mediaType: "application/pdf",
      contentBase64: "AAAA",
    };

    const attempts: readonly Promise<unknown>[] = [
      controller.list(engineer),
      controller.forOrder(engineer, uuid(1)),
      controller.upload(engineer, uuid(1), upload),
      controller.detail(engineer, uuid(2)),
      controller.read(engineer, uuid(2)),
      controller.update(engineer, uuid(2), {}),
      controller.setPayment(engineer, uuid(2), { paymentStatus: "Paid" }),
      controller.usePrice(engineer, uuid(2), uuid(3)),
    ];
    for (const attempt of attempts) {
      await expect(attempt).rejects.toBeInstanceOf(ApplicationFailureException);
    }
    expect(calls).toHaveLength(0);
  });

  it("tells the service who pressed Read, because the AI limits are per person", async () => {
    const { service, calls } = fakeService();
    await new InvoicesController(service).read(requestFor("Office"), uuid(2));

    expect(calls[0]).toMatchObject(["read", uuid(2), { id: "Office-1", role: "Office" }]);
  });

  it("refuses a file type that is not a picture or a PDF, and a malformed id", async () => {
    const { service, calls } = fakeService();
    const controller = new InvoicesController(service);
    const office = requestFor("Office");

    await expect(
      controller.upload(office, uuid(1), {
        originalFileName: "a.exe",
        mediaType: "application/x-msdownload",
        contentBase64: "AAAA",
      }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
    await expect(controller.detail(office, "not-an-id")).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    expect(calls).toHaveLength(0);
  });

  it("passes only what was sent, so an absent field is left alone and a blank one is cleared", async () => {
    const { service, calls } = fakeService();
    await new InvoicesController(service).update(requestFor("Office"), uuid(2), {
      invoiceNumber: "  INV-7 ",
      dueOn: "",
      lines: [{ description: "Valve", quantity: "2", orderLineId: uuid(9) }],
      checked: false,
    });

    expect(calls[0]?.[3]).toEqual({
      invoiceNumber: "INV-7",
      dueOn: null,
      lines: [
        {
          description: "Valve",
          quantity: "2",
          orderLineId: uuid(9),
        },
      ],
      checked: false,
    });
  });

  it("refuses a payment status it does not know and a line matched to something that is not an id", async () => {
    const { service } = fakeService();
    const controller = new InvoicesController(service);
    const office = requestFor("Office");

    await expect(
      controller.setPayment(office, uuid(2), { paymentStatus: "Settled" }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
    await expect(
      controller.update(office, uuid(2), { lines: [{ description: "x", orderLineId: "nope" }] }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
  });
});

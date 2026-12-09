import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import { describe, expect, it, vi } from "vitest";

import { AlertsController } from "../src/alerts/alerts.controller";
import { AlertsService } from "../src/alerts/alerts.service";
import { attachSession } from "../src/auth/request-context";
import { JobsController } from "../src/jobs/jobs.controller";
import type { JobStockService } from "../src/inventory/job-stock.service";
import type { StockService } from "../src/inventory/stock.service";
import type { JobsService } from "../src/jobs/jobs.service";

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
    issuedAt: "2026-12-07T09:00:00.000Z",
    expiresAt: "2026-12-07T21:00:00.000Z",
  });

  return request;
};

/**
 * A query builder that answers every chained call with itself and hands back
 * the next canned result when it is run. The queries are proved against real
 * PostgreSQL in alerts.db.spec.ts; what is checked here is what the service
 * does with the rows it gets.
 */
const databaseReturning = (...results: unknown[]): Kysely<StockControlDatabase> => {
  const queue = [...results];
  const chain: unknown = new Proxy(() => undefined, {
    get: (_target, property) =>
      property === "execute" || property === "executeTakeFirst"
        ? () => Promise.resolve(queue.shift())
        : () => chain,
  });

  return chain as Kysely<StockControlDatabase>;
};

describe("the alerts service", () => {
  it("returns a person's alerts newest first with how many are unread", async () => {
    const service = new AlertsService(
      databaseReturning(
        [
          {
            id: "a-1",
            kind: "LowStock",
            title: "Low stock: Valve",
            body: "2 ea available",
            link: "/inventory/i-1",
            created_at: new Date("2026-12-07T09:00:00Z"),
            read_at: null,
          },
          {
            id: "a-2",
            kind: "NewRequest",
            title: "New request",
            body: "3 ea",
            link: "/requests",
            created_at: new Date("2026-12-06T09:00:00Z"),
            read_at: new Date("2026-12-06T10:00:00Z"),
          },
        ],
        { count: "1" },
      ),
    );

    const result = await service.list("u-1");

    expect(result.unreadCount).toBe(1);
    expect(result.alerts.map((alert) => [alert.id, alert.readAt === null])).toEqual([
      ["a-1", true],
      ["a-2", false],
    ]);
  });

  it("changes nothing when asked to mark an empty list read", async () => {
    const database = databaseReturning();
    const service = new AlertsService(database);

    await expect(service.markRead("u-1", [])).resolves.toBeUndefined();
    await expect(service.markRead("u-1", ["a-1"])).resolves.toBeUndefined();
    await expect(service.markRead("u-1", undefined)).resolves.toBeUndefined();
  });

  it("offers an engineer only the alerts about their own requests and jobs, on unless switched off", async () => {
    const engineer = await new AlertsService(databaseReturning([])).preferences("u-1", "Engineer");
    expect(engineer.preferences.map((entry) => [entry.kind, entry.enabled])).toEqual([
      ["RequestDecided", true],
      ["JobSentBack", true],
      ["JobReopened", true],
    ]);

    const office = await new AlertsService(
      databaseReturning([{ kind: "LowStock", enabled: false }]),
    ).preferences("u-2", "Office");
    expect(office.preferences).toHaveLength(8);
    expect(office.preferences.find((entry) => entry.kind === "LowStock")?.enabled).toBe(false);
    expect(office.preferences.find((entry) => entry.kind === "NewRequest")?.enabled).toBe(true);
  });

  it("refuses to switch an alert the person's role never receives", async () => {
    const service = new AlertsService(databaseReturning());

    await expect(
      service.setPreferences("u-1", "Engineer", [{ kind: "NewRequest", enabled: false }]),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
  });

  it("saves each change and answers with the settings as they now stand", async () => {
    const service = new AlertsService(
      databaseReturning(undefined, [{ kind: "RequestDecided", enabled: false }]),
    );

    const result = await service.setPreferences("u-1", "Engineer", [
      { kind: "RequestDecided", enabled: false },
    ]);

    expect(result.preferences).toMatchObject([
      { kind: "RequestDecided", enabled: false },
      { kind: "JobSentBack", enabled: true },
      { kind: "JobReopened", enabled: true },
    ]);
  });
});

describe("the alerts routes", () => {
  const serviceStub = (): AlertsService =>
    ({
      list: vi.fn().mockResolvedValue({ alerts: [], unreadCount: 0 }),
      markRead: vi.fn().mockResolvedValue(undefined),
      preferences: vi.fn().mockResolvedValue({ preferences: [] }),
      setPreferences: vi.fn().mockResolvedValue({ preferences: [] }),
    }) as unknown as AlertsService;

  it("lists the caller's own alerts, and reads and changes only the caller's own settings", async () => {
    const service = serviceStub();
    const { list, markRead, setPreferences } = service as unknown as Record<
      "list" | "markRead" | "setPreferences",
      ReturnType<typeof vi.fn>
    >;
    const controller = new AlertsController(service);
    const request = requestFor("Engineer");

    await controller.list(request);
    await controller.markRead(request, { ids: ["a-1"] });
    await controller.markRead(request, {});
    await controller.preferences(request);
    await controller.setPreferences(request, {
      preferences: [{ kind: "RequestDecided", enabled: true }],
    });

    expect(list).toHaveBeenCalledWith("Engineer-1");
    expect(markRead).toHaveBeenNthCalledWith(1, "Engineer-1", ["a-1"]);
    expect(markRead).toHaveBeenNthCalledWith(2, "Engineer-1", undefined);
    expect(setPreferences).toHaveBeenCalledWith("Engineer-1", "Engineer", [
      { kind: "RequestDecided", enabled: true },
    ]);
  });

  it("refuses a malformed list of alerts or settings", async () => {
    const controller = new AlertsController(serviceStub());
    const request = requestFor("Office");

    await expect(controller.markRead(request, { ids: "a-1" })).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    await expect(controller.markRead(request, { ids: [1] })).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    await expect(controller.setPreferences(request, {})).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    await expect(
      controller.setPreferences(request, { preferences: [{ kind: "Nonsense", enabled: true }] }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
    await expect(
      controller.setPreferences(request, { preferences: [{ kind: "LowStock", enabled: "yes" }] }),
    ).rejects.toBeInstanceOf(ApplicationFailureException);
  });
});

describe("the routes for undo, put back and finishing a job", () => {
  const stubs = (): {
    controller: JobsController;
    jobStock: Record<string, ReturnType<typeof vi.fn>>;
  } => {
    const jobStock = {
      undoBookOut: vi.fn().mockResolvedValue({ transactionId: "t-9" }),
      putBack: vi.fn().mockResolvedValue({ transactionId: "t-8" }),
      finish: vi.fn().mockResolvedValue(undefined),
    };
    const jobs = { detail: vi.fn().mockResolvedValue({ id: "job-1" }) };

    return {
      controller: new JobsController(
        jobs as unknown as JobsService,
        {} as unknown as StockService,
        jobStock as unknown as JobStockService,
      ),
      jobStock,
    };
  };

  it("names the person, the lines and the place, taking nothing from the body but those", async () => {
    const { controller, jobStock } = stubs();
    const request = requestFor("Engineer");

    await controller.undoBookOut(request, { transactionIds: ["t-1"], actorUserId: "someone-else" });
    await controller.putBack(request, "job-1", {
      itemId: "i-1",
      quantity: "2",
      destinationLocationId: "l-1",
    });
    await controller.finish(request, "job-1", {
      destinationLocationId: "l-1",
      lines: [{ itemId: "i-1", used: "1", putBack: "1" }],
    });
    await controller.finish(request, "job-1", { lines: [] });

    expect(jobStock["undoBookOut"]).toHaveBeenCalledWith(
      expect.objectContaining({ actorUserId: "Engineer-1", transactionIds: ["t-1"] }),
    );
    expect(jobStock["putBack"]).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: "job-1", destinationLocationId: "l-1" }),
    );
    expect(jobStock["finish"]).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        destinationLocationId: "l-1",
        lines: [{ itemId: "i-1", used: "1", putBack: "1" }],
      }),
    );
    expect(jobStock["finish"]).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ destinationLocationId: null }),
    );
  });

  it("refuses an undo or a finish that does not say what it is about", async () => {
    const { controller } = stubs();
    const request = requestFor("Engineer");

    await expect(controller.undoBookOut(request, {})).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    await expect(controller.undoBookOut(request, { transactionIds: [] })).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    await expect(controller.undoBookOut(request, { transactionIds: [3] })).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
    await expect(controller.finish(request, "job-1", {})).rejects.toBeInstanceOf(
      ApplicationFailureException,
    );
  });
});

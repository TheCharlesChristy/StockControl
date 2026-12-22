import type { JobDetailView, ReservationView, StoreHoldingView } from "@stockcontrol/contracts";
import { describe, expect, it } from "vitest";

import type { QueuedCommand } from "../../offline/storage";
import { testItem, testJob } from "../../test/fake-api";
import {
  amountProblem,
  buildJobStockRows,
  isToTake,
  planTake,
  stepAmount,
  waitingToSend,
  type JobStockRow,
} from "./job-stock";

const reservation = testJob.reservations[0]!;

const setAside = (id: string, outstanding: string): ReservationView => ({
  ...reservation,
  id,
  quantityReserved: outstanding,
  quantityCollected: "0.000",
  quantityOutstanding: outstanding,
});

const store = (code: string, quantity: string): StoreHoldingView => ({
  locationId: `at-${code}`,
  code,
  name: code,
  quantity,
});

const withLines = (...reservations: readonly ReservationView[]): JobDetailView => ({
  ...testJob,
  reservations,
  jobSiteStock: [],
});

const onlyRow = (job: JobDetailView, waiting?: ReadonlyMap<string, number>): JobStockRow =>
  buildJobStockRows(job, waiting)[0]!;

const queued = (over: Partial<QueuedCommand>): QueuedCommand => ({
  id: "command-1",
  userId: "user-engineer",
  kind: "collect",
  path: `/reservations/${reservation.id}/collect`,
  body: { sourceLocationId: "location-1", quantity: "12" },
  summary: "Take 12",
  performedAt: "2026-12-22T09:00:00.000Z",
  status: "waiting",
  problem: null,
  ...over,
});

describe("the lines of a job", () => {
  it("adds up what several people set aside of one part", () => {
    const row = onlyRow(withLines(setAside("one", "0.100"), setAside("two", "0.200")));

    expect(row).toMatchObject({ setAside: 0.3, left: 0.3, most: 0.3, onSite: 0 });
  });

  it("keeps the name of a part that has all been taken", () => {
    const rows = buildJobStockRows({
      ...testJob,
      reservations: [{ ...reservation, status: "Fulfilled" }],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: testItem.name, left: 0, onSite: 20, open: [] });
    expect(isToTake(rows[0]!)).toBe(false);
  });

  it("offers no more than the stores hold", () => {
    const row = onlyRow(withLines({ ...reservation, stores: [store("MAIN-A1", "12.500")] }));

    expect(row).toMatchObject({ left: 30, most: 12.5 });
  });
});

/*
 * Failure mode: with no signal the page keeps the figures from before, so parts
 * already taken looked untaken and were booked to the job a second time.
 */
describe("what is waiting to send", () => {
  it("is not offered again", () => {
    const row = onlyRow(testJob, waitingToSend([queued({}), queued({ id: "command-2" })]));

    expect(row).toMatchObject({ left: 6, waitingToSend: 24, most: 6 });
  });

  it("stays on the list once it covers everything, so it does not look lost", () => {
    const row = onlyRow(
      testJob,
      waitingToSend([queued({ body: { sourceLocationId: "location-1", quantity: "30" } })]),
    );

    expect(row).toMatchObject({ left: 0, most: 0 });
    expect(isToTake(row)).toBe(true);
  });

  it("leaves out what the server refused and what was for something else", () => {
    const waiting = waitingToSend([
      queued({ status: "needs-attention" }),
      queued({ kind: "put-back", path: "/jobs/job-1/put-back" }),
    ]);

    expect(waiting.size).toBe(0);
  });
});

describe("planning a take", () => {
  it("sends one movement when the fullest store can fill it", () => {
    expect(planTake(onlyRow(testJob), 30)).toEqual([
      {
        reservationId: reservation.id,
        sourceLocationId: "location-1",
        sourceCode: "MAIN-A1",
        quantity: "30",
      },
    ]);
  });

  it("goes on to the next store, and the next reservation, only when it has to", () => {
    const stores = [store("BIG", "8.000"), store("SMALL", "5.000")];
    const row = onlyRow(
      withLines({ ...setAside("one", "6.000"), stores }, { ...setAside("two", "6.000"), stores }),
    );

    expect(
      planTake(row, 11).map((step) => [step.reservationId, step.sourceCode, step.quantity]),
    ).toEqual([
      ["one", "BIG", "6"],
      ["two", "BIG", "2"],
      ["two", "SMALL", "3"],
    ]);
  });

  it("does not take again from a reservation this phone has already emptied", () => {
    const stores = [store("BIG", "80.000")];
    const waiting = new Map([["one", 6]]);
    const job = withLines(
      { ...setAside("one", "6.000"), stores },
      { ...setAside("two", "4.000"), stores },
    );

    expect(planTake(onlyRow(job, waiting), 4, waiting).map((step) => step.reservationId)).toEqual([
      "two",
    ]);
  });
});

describe("the amount beside a ticked part", () => {
  const row = onlyRow(testJob);
  const short = onlyRow(withLines({ ...reservation, stores: [store("MAIN-A1", "4.000")] }));

  it.each(["", "0", "-1", "two", "1.2345", "."])(
    "asks for a real amount instead of %j",
    (typed) => {
      expect(amountProblem(row, typed)).toBe("Enter how many you are taking.");
    },
  );

  it("says whether the job or the store is what limits it", () => {
    expect(amountProblem(row, "30")).toBeUndefined();
    expect(amountProblem(row, "31")).toBe("Only 30 to take.");
    expect(amountProblem(short, "5")).toBe("Only 4 in the store.");
  });

  it("steps by one between one and all of it", () => {
    expect(stepAmount(row, "30", 1)).toBe("30");
    expect(stepAmount(row, "2", -1)).toBe("1");
    expect(stepAmount(row, "1", -1)).toBe("1");
    expect(stepAmount(row, "1.5", 1)).toBe("2.5");
    expect(stepAmount(row, "", 1)).toBe("1");
  });

  it("does not step a part measured in fractions past what there is", () => {
    const litre = onlyRow(withLines({ ...setAside("one", "0.800"), unit: "L" }));

    expect(stepAmount(litre, "0.8", -1)).toBe("0.8");
    expect(stepAmount(litre, "0.8", 1)).toBe("0.8");
  });
});

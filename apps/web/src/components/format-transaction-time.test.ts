import { describe, expect, it } from "vitest";

import { formatDateTime, formatTransactionTime } from "./DataStates";

describe("when a ledger line is said to have happened", () => {
  it("is just the time it was recorded for an ordinary booking", () => {
    expect(formatTransactionTime({ occurredAt: "2026-12-18T10:00:00.000Z" })).toBe(
      formatDateTime("2026-12-18T10:00:00.000Z"),
    );
    expect(
      formatTransactionTime({ occurredAt: "2026-12-18T10:00:00.000Z", performedOfflineAt: null }),
    ).toBe(formatDateTime("2026-12-18T10:00:00.000Z"));
  });

  /*
   * The office reads the ledger to answer "when did he take that?". A booking
   * sent from a basement an hour later is recorded an hour late, and the answer
   * to that question is the earlier time.
   */
  it("also says when it was really done, for a booking made without signal", () => {
    const text = formatTransactionTime({
      occurredAt: "2026-12-18T11:00:00.000Z",
      performedOfflineAt: "2026-12-18T10:00:00.000Z",
    });

    expect(text).toContain(formatDateTime("2026-12-18T11:00:00.000Z"));
    expect(text).toContain(`done offline, ${formatDateTime("2026-12-18T10:00:00.000Z")}`);
  });
});

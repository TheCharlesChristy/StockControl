import { describe, expect, it } from "vitest";

import { costOf, formatMoney, parseMoney } from "../../src/stock/money";
import { quantityFromDatabase } from "../../src/stock/quantity";

describe("money in pounds", () => {
  it("parses whole pounds, pence and four-decimal prices exactly", () => {
    expect(parseMoney("2")).toBe(20_000n);
    expect(parseMoney("2.5")).toBe(25_000n);
    expect(parseMoney("0.0312")).toBe(312n);
    expect(parseMoney(" 4.50 ")).toBe(45_000n);
  });

  /* A fifth decimal would be rounded without anyone knowing, so it is refused. */
  it("refuses anything that is not a plain non-negative amount", () => {
    for (const bad of ["", "-1", "1.23456", "1,50", "£2", "abc", "123456789", "1."]) {
      expect(parseMoney(bad), bad).toBeNull();
    }
  });

  it("formats to four decimals, including a negative amount", () => {
    expect(formatMoney(25_000n)).toBe("2.5000");
    expect(formatMoney(312n)).toBe("0.0312");
    expect(formatMoney(-45_000n)).toBe("-4.5000");
  });

  /* A thousand washers at 3.12p is 31.20, not 31.200000000000003. */
  it("prices a quantity exactly and rounds half up to the ten-thousandth", () => {
    expect(formatMoney(costOf(quantityFromDatabase("1000.000"), "0.0312"))).toBe("31.2000");
    expect(formatMoney(costOf(quantityFromDatabase("0.001"), "0.0005"))).toBe("0.0000");
    expect(formatMoney(costOf(quantityFromDatabase("0.500"), "0.0003"))).toBe("0.0002");
  });
});

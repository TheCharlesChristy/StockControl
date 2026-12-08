import { describe, expect, it } from "vitest";

import { roundUpToPacks } from "../../src/purchasing/purchasing.service";
import { parseQuantity } from "../../src/stock/quantity";

const q = (value: string): NonNullable<ReturnType<typeof parseQuantity>> => parseQuantity(value)!;

describe("rounding an order up to whole packs", () => {
  /* The mockup's own case: 18 short, sold in twelves, is two packs. */
  it("orders whole packs, never less than is needed", () => {
    expect(roundUpToPacks(q("18"), q("12"))).toBe(q("24"));
    expect(roundUpToPacks(q("12"), q("12"))).toBe(q("12"));
    expect(roundUpToPacks(q("0.001"), q("12"))).toBe(q("12"));
  });

  it("leaves the gap alone when a part is sold singly", () => {
    expect(roundUpToPacks(q("7"), q("1"))).toBe(q("7"));
  });

  it("copes with a pack that is not a whole number", () => {
    expect(roundUpToPacks(q("3"), q("2.5"))).toBe(q("5"));
  });
});

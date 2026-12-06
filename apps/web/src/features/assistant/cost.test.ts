import { describe, expect, it } from "vitest";

import { costText, formatUsd } from "./cost";

describe("saying what a reply cost", () => {
  it("never says “about less than”", () => {
    expect(costText({ estimatedCostUsd: 0.004, priced: true, calls: 1 })).toBe(
      "Cost less than $0.01 of AI credit (an estimate, not an invoice)",
    );
  });

  it("gives an amount when there is one", () => {
    expect(costText({ estimatedCostUsd: 0.37, priced: true, calls: 3 })).toBe(
      "Cost about $0.37 of AI credit (an estimate, not an invoice)",
    );
  });

  it("does not pretend a model with no known price was free", () => {
    expect(costText({ estimatedCostUsd: 0, priced: false, calls: 1 })).toMatch(
      /price is not known/u,
    );
  });

  it("formats whole cents, and a fraction of one", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(0.001)).toBe("less than $0.01");
    expect(formatUsd(12.5)).toBe("$12.50");
  });
});

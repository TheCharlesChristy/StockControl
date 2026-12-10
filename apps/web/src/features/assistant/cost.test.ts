import { describe, expect, it } from "vitest";

import { formatUsd } from "./cost";

describe("formatting a dollar amount", () => {
  it("formats whole cents, and a fraction of one", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(0.001)).toBe("less than $0.01");
    expect(formatUsd(12.5)).toBe("$12.50");
  });
});

import { describe, expect, it } from "vitest";

import { decimalText } from "./decimal-input";

describe("typing a quantity on a comma-decimal phone", () => {
  it("turns the comma the phone's keypad types into a decimal point", () => {
    expect(decimalText("1,5")).toBe("1.5");
    expect(decimalText("0,25")).toBe("0.25");
  });

  it("leaves a number that already uses a point alone", () => {
    expect(decimalText("12.5")).toBe("12.5");
    expect(decimalText("40")).toBe("40");
  });
});

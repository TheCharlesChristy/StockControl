import { describe, expect, it } from "vitest";

import { formatPounds } from "./money";

describe("showing a cost in pounds", () => {
  it("shows pence, not four decimals, for an ordinary price", () => {
    expect(formatPounds("0.6200")).toBe("£0.62");
    expect(formatPounds("162.0000")).toBe("£162.00");
  });

  /* A washer at 3.12p must not round to £0.03 on screen and then not add up. */
  it("keeps the extra decimals a fractional-penny price really has", () => {
    expect(formatPounds("0.0312")).toBe("£0.0312");
  });

  it("groups thousands and keeps a minus sign", () => {
    expect(formatPounds("12345.5000")).toBe("£12,345.50");
    expect(formatPounds("-4.5000")).toBe("-£4.50");
  });
});

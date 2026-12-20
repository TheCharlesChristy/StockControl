import { describe, expect, it } from "vitest";

import { previewCost, previewEach, tenThousandths } from "./pack-money";

describe("previewing what a choice of packs costs", () => {
  it("adds packs times pack price without float rounding", () => {
    expect(
      previewCost([
        { packs: "3", packPrice: "0.1000" },
        { packs: "6", packPrice: "0.2000" },
      ]),
    ).toBe("1.5000");
  });

  it("shows nothing for a half-typed number of packs or a pack with no price", () => {
    expect(previewCost([{ packs: "", packPrice: "3.0000" }])).toBeNull();
    expect(previewCost([{ packs: "1.5", packPrice: "3.0000" }])).toBeNull();
    expect(previewCost([{ packs: "2", packPrice: null }])).toBeNull();
  });

  it("works out the price each from the pack price, to the ten-thousandth", () => {
    expect(previewEach("4", "100")).toBe("0.0400");
    expect(previewEach("37.20", "12")).toBe("3.1000");
    expect(previewEach("1", "3")).toBe("0.3333");
  });

  it("gives nothing for a size of nothing or text that is not a number", () => {
    expect(previewEach("4", "0")).toBeNull();
    expect(previewEach("4", "abc")).toBeNull();
    expect(previewEach("x", "10")).toBeNull();
    expect(tenThousandths("1.23456")).toBeNull();
    expect(tenThousandths(null)).toBeNull();
  });
});

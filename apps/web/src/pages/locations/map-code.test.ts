import { describe, expect, it } from "vitest";

import { mapCodeFor } from "./map-code";

describe("mapCodeFor", () => {
  it("makes a code out of the name so only the name has to be typed", () => {
    expect(mapCodeFor("Main stockroom", [])).toBe("MAP-MAIN-STOCKROOM");
  });

  it("drops accents and punctuation the server's code format would refuse", () => {
    expect(mapCodeFor("  Café & Bar (upstairs)! ", [])).toBe("MAP-CAFE-BAR-UPSTAIRS");
  });

  it("numbers a clash instead of showing an error nobody can act on", () => {
    expect(mapCodeFor("Van", ["MAP-VAN"])).toBe("MAP-VAN-2");
    expect(mapCodeFor("Van", ["map-van", "MAP-VAN-2"])).toBe("MAP-VAN-3");
  });

  it("stays inside the longest code the server accepts, even with a suffix", () => {
    const name = "A very long name for a stockroom that goes on and on";
    const first = mapCodeFor(name, []);
    expect(first.length).toBeLessThanOrEqual(32);
    const second = mapCodeFor(name, [first]);
    expect(second.length).toBeLessThanOrEqual(32);
    expect(second).not.toBe(first);
    expect(second.endsWith("-2")).toBe(true);
  });

  it("still gives a usable code when the name has no letters or digits", () => {
    expect(mapCodeFor("???", [])).toBe("MAP-NEW");
    expect(mapCodeFor("???", ["MAP-NEW"])).toBe("MAP-NEW-2");
  });
});

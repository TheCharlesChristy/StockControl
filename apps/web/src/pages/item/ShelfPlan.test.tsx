import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ItemDetailView, MapLocationView, MapView } from "@stockcontrol/contracts";
import { describe, expect, it, vi } from "vitest";

import { testItemDetail, testMap, testRectangleLocation } from "../../test/fake-api";
import { planFor, ShelfPlan, stripAround, wholeMap } from "./ShelfPlan";

const shelf = (code: string, x: number, y: number, width = 0.2, height = 0.2): MapLocationView => ({
  ...testRectangleLocation,
  id: `at-${code}`,
  code,
  geometry: { kind: "Rectangle", x, y, width, height },
});

const map = (code: string, ...locations: readonly MapLocationView[]): MapView => ({
  ...testMap,
  id: code,
  code,
  name: code,
  locations,
});

const heldAt = (...places: readonly (readonly [string, string])[]): ItemDetailView => ({
  ...testItemDetail,
  balances: places.map(([code, quantity]) => ({
    locationId: `at-${code}`,
    locationCode: code,
    locationName: code,
    kind: "Store",
    quantity,
  })),
});

const main = map("MAIN", shelf("MAIN-A1", 0.1, 0.05), shelf("GOODS-IN", 0.5, 0.75, 0.4));
const bulk = map("BULK", shelf("BULK-01", 0.1, 0.1));

describe("the plan of where a part is", () => {
  it("draws the store with the fullest shelf in it", () => {
    const plan = planFor(heldAt(["MAIN-A1", "3.000"], ["BULK-01", "40.000"]), [main, bulk]);

    expect(plan?.map.code).toBe("BULK");
    expect(plan?.shelf.code).toBe("BULK-01");
  });

  it("falls back to a shelf that is on a map when the fullest is on none", () => {
    const plan = planFor(heldAt(["YARD", "90.000"], ["MAIN-A1", "3.000"]), [main, bulk]);

    expect(plan?.shelf.code).toBe("MAIN-A1");
  });

  it("shows a strip of the map that always has the whole shelf in it", () => {
    for (const location of main.locations) {
      const view = stripAround(main.locations, location);
      const box = location.geometry.kind === "Rectangle" ? location.geometry : undefined;

      expect(view.height).toBeCloseTo(view.width / 2);
      expect(view.y).toBeLessThanOrEqual(box!.y * 1000);
      expect(view.y + view.height).toBeGreaterThanOrEqual((box!.y + box!.height) * 1000);
    }
  });

  it("gives a lone shelf some room rather than filling the plan with it", () => {
    expect(wholeMap(bulk.locations).width).toBe(600);
  });

  it("opens the map when it is pressed, and labels a narrow bay with the end of its code", async () => {
    const onOpen = vi.fn();
    const narrow = map("MAIN", shelf("MAIN-A1", 0.05, 0.1, 0.1), shelf("GOODS-IN", 0.5, 0.1, 0.45));
    const { container } = render(
      <ShelfPlan item={heldAt(["MAIN-A1", "3.000"])} maps={[narrow]} onOpen={onOpen} />,
    );

    expect([...container.querySelectorAll("text")].map((text) => text.textContent)).toEqual([
      "A1",
      "GOODS-IN",
    ]);
    await userEvent.click(
      screen.getByRole("button", { name: "Open the map of MAIN, with MAIN-A1 marked" }),
    );
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("draws nothing for a part that is on no map", () => {
    const { container } = render(
      <ShelfPlan item={heldAt(["YARD", "3.000"])} maps={[main]} onOpen={vi.fn()} />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});

import { describe, expect, it } from "vitest";

import { eachPrice, packsIn } from "../../src/purchasing/pack-pricing";
import { buyOptions, cheapestMix, type PackOffer } from "../../src/purchasing/pack-recommendation";

const pence = (pounds: string): bigint => BigInt(Math.round(Number(pounds) * 10_000));

const offer = (
  id: string,
  size: number,
  price: string | null,
  supplier = "Plumbase",
): PackOffer => ({
  packId: id,
  supplierId: supplier.toLowerCase(),
  supplierName: supplier,
  size: size * 1_000,
  price: price === null ? null : pence(price),
});

const single = offer("single", 1, "0.85");
const bag = offer("bag", 10, "6.50");
const box = offer("box", 100, "52.00");

const priced = (packs: readonly PackOffer[]): (PackOffer & { price: bigint })[] =>
  packs.filter((pack): pack is PackOffer & { price: bigint } => pack.price !== null);

describe("the cheapest way to cover a gap", () => {
  /*
   * Why this exists: the cheapest pack each is not the cheapest way to buy.
   * Twenty-four short, a box of a hundred is the best price each and the worst
   * thing to order.
   */
  it("mixes packs when that costs least, and beats both one pack type and the best price each", () => {
    const mix = cheapestMix(24_000, priced([single, bag, box]));

    expect([...(mix?.counts ?? [])].sort()).toEqual([
      ["bag", 2],
      ["single", 4],
    ]);
    expect(mix).toMatchObject({ units: 24_000, cost: pence("16.40") });
  });

  it("takes a bigger pack when it is cheaper than the singles it replaces, and accepts a surplus", () => {
    const mix = cheapestMix(9_000, priced([offer("single", 1, "1.00"), offer("bag", 10, "6.00")]));

    expect(mix).toMatchObject({ units: 10_000, cost: pence("6.00") });
  });

  it("leaves the least over among equal costs", () => {
    const mix = cheapestMix(5_000, priced([offer("five", 5, "10.00"), offer("ten", 10, "10.00")]));

    expect(mix?.units).toBe(5_000);
  });

  it("works in part units, such as metres, and never drifts", () => {
    const mix = cheapestMix(
      7_500,
      priced([offer("length", 3, "14.40"), offer("half", 0.5, "2.50")]),
    );

    /* Two lengths (6 m, 28.80) and three halves (1.5 m, 7.50) is 7.5 m exactly. */
    expect(mix).toMatchObject({ units: 7_500, cost: pence("36.30") });
  });

  it("copes with a very large gap without searching every amount", () => {
    const mix = cheapestMix(
      500_000_000,
      priced([single, bag, box, offer("pallet", 5_000, "2000.00")]),
    );

    /* Half a million units: a hundred pallets, with nothing left to add. */
    expect(mix).toMatchObject({ units: 500_000_000, cost: pence("2000.00") * 100n });
  });

  it("buys nothing when nothing is short, or nothing has a price", () => {
    expect(cheapestMix(0, priced([single]))).toBeNull();
    expect(cheapestMix(5_000, [])).toBeNull();
  });
});

describe("the options offered for a part", () => {
  it("puts the cheapest mix first and then the ways it is usually bought", () => {
    const options = buyOptions(24_000, [single, bag, box]);

    expect(options.map((option) => option.kind)).toEqual(["cheapest", "onePackType", "bestEach"]);
    expect(options.map((option) => option.cost)).toEqual([
      pence("16.40"),
      pence("19.50"),
      pence("52.00"),
    ]);
    expect(options[1]?.lines).toEqual([{ packId: "bag", packs: 3 }]);
    expect(options[2]?.lines).toEqual([{ packId: "box", packs: 1 }]);
  });

  it("offers another supplier's cheapest mix behind the winner's, and ranks by total cost", () => {
    const trade = offer("trade", 25, "21.00", "Screwfix Trade");
    const options = buyOptions(24_000, [single, bag, box, trade]);

    expect(options[0]?.supplierName).toBe("Plumbase");
    expect(options.at(-1)).toMatchObject({ kind: "otherSupplier", supplierName: "Screwfix Trade" });

    const cheaperElsewhere = buyOptions(24_000, [
      single,
      offer("tradeBag", 25, "9.00", "Screwfix Trade"),
    ]);
    expect(cheaperElsewhere[0]?.supplierName).toBe("Screwfix Trade");
  });

  it("does not repeat an option that is already the recommendation", () => {
    const options = buyOptions(10_000, [bag, box]);

    expect(options).toHaveLength(2);
    expect(options[0]?.lines).toEqual([{ packId: "bag", packs: 1 }]);
  });

  it("offers an unpriced supplier last, with no cost, so nothing is lost", () => {
    const options = buyOptions(24_000, [offer("a", 12, null, "Acme"), bag]);

    expect(options.map((option) => [option.supplierName, option.cost])).toEqual([
      ["Plumbase", pence("19.50")],
      ["Acme", null],
    ]);
    expect(options[1]?.lines).toEqual([{ packId: "a", packs: 2 }]);
  });

  it("offers nothing for a part nobody sells or that is not short", () => {
    expect(buyOptions(24_000, [])).toEqual([]);
    expect(buyOptions(0, [bag])).toEqual([]);
  });
});

describe("pack pricing", () => {
  it("works out the price each to the ten-thousandth", () => {
    expect(eachPrice("6.5000", "10.000")).toBe("0.6500");
    expect(eachPrice("10.0000", "3.000")).toBe("3.3333");
    expect(eachPrice("2.0000", "0.500")).toBe("4.0000");
    expect(eachPrice(null, "10.000")).toBeNull();
  });

  it("counts whole packs in a number of units", () => {
    expect(packsIn("30.000", "10.000")).toBe("3.000");
    expect(packsIn("15.000", "3.000")).toBe("5.000");
  });
});

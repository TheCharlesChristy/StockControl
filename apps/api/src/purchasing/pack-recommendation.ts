import type { OrderOptionKind } from "@stockcontrol/contracts";

/*
 * How to buy what is short, worked out exactly and never applied by itself.
 * A person presses "Use this" before anything lands on a draft, so the answer
 * only has to be a good, explainable suggestion: the lowest total cost to cover
 * the gap, which is not always the lowest price each. Twenty-four short, three
 * bags of ten at 6.50 beat one box of a hundred at 52.00 even though the box is
 * cheaper per unit, and two bags plus four singles beat both.
 *
 * Sizes are whole thousandths of a unit and prices whole ten-thousandths of a
 * pound, the same scales the database uses, so nothing here touches a float.
 */

export interface PackOffer {
  readonly packId: string;
  readonly supplierId: string;
  readonly supplierName: string;
  /** In thousandths of a unit; always above zero. */
  readonly size: number;
  /** In ten-thousandths of a pound; null when the supplier's list has no price for it. */
  readonly price: bigint | null;
}

export interface OptionLine {
  readonly packId: string;
  readonly packs: number;
}

export interface BuyOption {
  readonly kind: OrderOptionKind;
  readonly supplierId: string;
  readonly supplierName: string;
  readonly lines: readonly OptionLine[];
  /** Thousandths of a unit the option brings in. */
  readonly units: number;
  /** Ten-thousandths of a pound; null when an unpriced pack is part of it. */
  readonly cost: bigint | null;
}

/** States of the exact search. Above this the best-value pack takes the bulk first. */
const SEARCH_LIMIT = 50_000;

const greatestCommonDivisor = (left: number, right: number): number =>
  right === 0 ? left : greatestCommonDivisor(right, left % right);

interface Priced extends PackOffer {
  readonly price: bigint;
}

const isPriced = (offer: PackOffer): offer is Priced => offer.price !== null;

/** Whether one pack is cheaper per unit than another; cross-multiplied so nothing is divided. */
const cheaperEach = (left: Priced, right: Priced): boolean =>
  left.price * BigInt(right.size) < right.price * BigInt(left.size);

interface Mix {
  readonly counts: ReadonlyMap<string, number>;
  readonly units: number;
  readonly cost: bigint;
}

/**
 * The cheapest whole packs that bring in at least `short`. Among equal costs
 * the one with the least left over wins, then the fewest packs. Exact for any
 * realistic gap; for a very large one the best-value pack takes the bulk and
 * the remainder is still searched exactly.
 */
export function cheapestMix(short: number, packs: readonly Priced[]): Mix | null {
  if (short <= 0 || packs.length === 0) return null;

  const step = packs.reduce((divisor, pack) => greatestCommonDivisor(divisor, pack.size), 0);
  const sizes = packs.map((pack) => pack.size / step);
  const target = Math.ceil(short / step);

  const counts = new Map<string, number>();
  let remaining = target;

  if (target > SEARCH_LIMIT * 2) {
    let best = 0;

    for (let index = 1; index < packs.length; index += 1) {
      const candidate = packs[index];
      const incumbent = packs[best];

      if (
        candidate !== undefined &&
        incumbent !== undefined &&
        (cheaperEach(candidate, incumbent) ||
          (!cheaperEach(incumbent, candidate) && candidate.size > incumbent.size))
      ) {
        best = index;
      }
    }

    const bulk = packs[best];
    const bulkSize = sizes[best];

    if (bulk !== undefined && bulkSize !== undefined) {
      const copies = Math.max(0, Math.floor((target - SEARCH_LIMIT) / bulkSize));

      if (copies > 0) counts.set(bulk.packId, copies);
      remaining = target - copies * bulkSize;
    }
  }

  const cost: bigint[] = [0n];
  const units: number[] = [0];
  const choice: number[] = [-1];

  for (let amount = 1; amount <= remaining; amount += 1) {
    let bestCost: bigint | null = null;
    let bestUnits = 0;
    let bestChoice = -1;

    for (let index = 0; index < packs.length; index += 1) {
      const pack = packs[index];
      const size = sizes[index];

      if (pack === undefined || size === undefined) continue;

      const before = Math.max(0, amount - size);
      const totalCost = (cost[before] ?? 0n) + pack.price;
      const totalUnits = (units[before] ?? 0) + size;
      const better =
        bestCost === null ||
        totalCost < bestCost ||
        (totalCost === bestCost && totalUnits < bestUnits);

      if (better) {
        bestCost = totalCost;
        bestUnits = totalUnits;
        bestChoice = index;
      }
    }

    cost.push(bestCost ?? 0n);
    units.push(bestUnits);
    choice.push(bestChoice);
  }

  let position = remaining;

  while (position > 0) {
    const index = choice[position] ?? -1;
    const pack = packs[index];
    const size = sizes[index];

    if (pack === undefined || size === undefined) break;

    counts.set(pack.packId, (counts.get(pack.packId) ?? 0) + 1);
    position = Math.max(0, position - size);
  }

  let totalUnits = 0;
  let totalCost = 0n;

  for (const pack of packs) {
    const count = counts.get(pack.packId) ?? 0;

    totalUnits += count * pack.size;
    totalCost += BigInt(count) * pack.price;
  }

  return { counts, units: totalUnits, cost: totalCost };
}

const optionOf = (
  kind: OrderOptionKind,
  supplier: { readonly supplierId: string; readonly supplierName: string },
  packs: readonly PackOffer[],
  counts: ReadonlyMap<string, number>,
): BuyOption => {
  const lines = packs
    .filter((pack) => (counts.get(pack.packId) ?? 0) > 0)
    .sort((left, right) => left.size - right.size)
    .map((pack) => ({ packId: pack.packId, packs: counts.get(pack.packId) ?? 0 }));
  let units = 0;
  let cost: bigint | null = 0n;

  for (const line of lines) {
    const pack = packs.find((candidate) => candidate.packId === line.packId);

    if (pack === undefined) continue;

    units += line.packs * pack.size;
    cost = cost === null || pack.price === null ? null : cost + BigInt(line.packs) * pack.price;
  }

  return {
    kind,
    supplierId: supplier.supplierId,
    supplierName: supplier.supplierName,
    lines,
    units,
    cost,
  };
};

const keyOf = (option: BuyOption): string =>
  `${option.supplierId}|${option.lines.map((line) => `${line.packId}x${String(line.packs)}`).join(",")}`;

/** One pack type, enough of it to cover the gap. */
const single = (pack: PackOffer, short: number): { readonly counts: Map<string, number> } => ({
  counts: new Map([[pack.packId, Math.ceil(short / pack.size)]]),
});

/**
 * Every sensible way to cover `short`, best first. The first option is the
 * recommendation: the lowest total cost, from the supplier that offers it.
 * Behind it come, for that supplier, "one pack type only" and "best value
 * each", then the cheapest mix from each other supplier. A supplier whose
 * packs have no prices is offered only after every priced one, with no cost.
 */
export function buyOptions(short: number, offers: readonly PackOffer[]): readonly BuyOption[] {
  if (short <= 0) return [];

  const suppliers = new Map<string, PackOffer[]>();

  for (const offer of offers) {
    suppliers.set(offer.supplierId, [...(suppliers.get(offer.supplierId) ?? []), offer]);
  }

  const ranked: { readonly option: BuyOption; readonly packs: readonly PackOffer[] }[] = [];

  for (const packs of suppliers.values()) {
    const first = packs[0];

    if (first === undefined) continue;

    const supplier = { supplierId: first.supplierId, supplierName: first.supplierName };
    const priced = packs.filter(isPriced);
    const mix = cheapestMix(short, priced);

    if (mix !== null) {
      ranked.push({ option: optionOf("cheapest", supplier, packs, mix.counts), packs });
      continue;
    }

    /* Nothing priced: the pack that leaves least over, so the person still sees something to order. */
    const closest = [...packs].sort(
      (left, right) =>
        Math.ceil(short / left.size) * left.size - Math.ceil(short / right.size) * right.size ||
        left.size - right.size,
    )[0];

    if (closest !== undefined) {
      ranked.push({
        option: optionOf("cheapest", supplier, packs, single(closest, short).counts),
        packs,
      });
    }
  }

  ranked.sort((left, right) => {
    if (left.option.cost === null || right.option.cost === null) {
      if (left.option.cost === right.option.cost) {
        return left.option.supplierName.localeCompare(right.option.supplierName);
      }

      return left.option.cost === null ? 1 : -1;
    }

    return (
      Number(left.option.cost - right.option.cost) ||
      left.option.units - right.option.units ||
      left.option.supplierName.localeCompare(right.option.supplierName)
    );
  });

  const [winner, ...others] = ranked;

  if (winner === undefined) return [];

  const options: BuyOption[] = [winner.option];
  const seen = new Set([keyOf(winner.option)]);
  const supplier = {
    supplierId: winner.option.supplierId,
    supplierName: winner.option.supplierName,
  };
  const winnerPriced = winner.packs.filter(isPriced);

  const add = (option: BuyOption): void => {
    if (seen.has(keyOf(option))) return;

    seen.add(keyOf(option));
    options.push(option);
  };

  if (winnerPriced.length > 0) {
    const onePackType = winnerPriced
      .map((pack) => ({ pack, cost: BigInt(Math.ceil(short / pack.size)) * pack.price }))
      .sort(
        (left, right) =>
          Number(left.cost - right.cost) ||
          Math.ceil(short / left.pack.size) * left.pack.size -
            Math.ceil(short / right.pack.size) * right.pack.size,
      )[0];

    if (onePackType !== undefined) {
      add(optionOf("onePackType", supplier, winner.packs, single(onePackType.pack, short).counts));
    }

    const bestEach = winnerPriced.reduce((best, pack) =>
      cheaperEach(pack, best) || (!cheaperEach(best, pack) && pack.size > best.size) ? pack : best,
    );

    add(optionOf("bestEach", supplier, winner.packs, single(bestEach, short).counts));
  }

  for (const other of others.slice(0, 3)) {
    add({ ...other.option, kind: "otherSupplier" });
  }

  return options;
}

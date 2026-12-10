import { formatMoney, parseMoney } from "../stock/money";
import { formatQuantity, quantityFromDatabase, type Quantity } from "../stock/quantity";

/*
 * Pack arithmetic. A pack's price is for the whole pack, so "each" is derived
 * and rounded to the ten-thousandth that money is held to; the cost of an order
 * line is worked out from whole packs, not from that rounded each, so a pack of
 * three at 10.00 never turns into a line that costs 9.9999.
 */

/** The price of one unit: pack price over pack size, rounded to the nearest ten-thousandth. */
export function eachPrice(packPrice: string | null, packSize: string): string | null {
  if (packPrice === null) return null;

  const price = parseMoney(packPrice);
  const size = BigInt(quantityFromDatabase(packSize));

  if (price === null || size <= 0n) return null;

  /* A size is in thousandths of a unit, so the ×1000 keeps the scale of the price. */
  return formatMoney((price * 1_000n + size / 2n) / size);
}

/** Whole packs in a number of units, for showing; the database keeps every pack line a whole number of packs. */
export function packsIn(units: string, packSize: string): string {
  const size = quantityFromDatabase(packSize);

  return formatQuantity(Math.round((quantityFromDatabase(units) * 1_000) / size) as Quantity);
}

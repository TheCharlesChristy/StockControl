/*
 * A preview of what a choice of packs would cost, so a person building a line
 * by hand sees a figure as they type. The server prices the order itself when it
 * is made and always has the last word; nothing here is stored or sent. Whole
 * numbers of ten-thousandths of a pound, so a preview never shows a float's
 * 0.30000000000000004.
 */

const SCALE = 10_000n;

/** Pounds as a decimal string to whole ten-thousandths; null for anything else, so a half-typed price shows nothing. */
export function tenThousandths(value: string | null): bigint | null {
  if (value === null) return null;

  const match = /^(\d{1,8})(?:\.(\d{1,4}))?$/u.exec(value.trim());

  if (match === null) return null;

  return BigInt(match[1] ?? "0") * SCALE + BigInt((match[2] ?? "").padEnd(4, "0"));
}

export function poundsFromTenThousandths(amount: bigint): string {
  const whole = amount / SCALE;
  const fraction = String(amount % SCALE).padStart(4, "0");

  return `${String(whole)}.${fraction}`;
}

/** Packs times pack price, summed; null if any line has no price or no whole number of packs yet. */
export function previewCost(
  lines: readonly { readonly packPrice: string | null; readonly packs: string }[],
): string | null {
  let total = 0n;

  for (const line of lines) {
    const price = tenThousandths(line.packPrice);
    const count = /^\d{1,7}$/u.test(line.packs.trim()) ? BigInt(line.packs.trim()) : null;

    if (price === null || count === null) return null;

    total += price * count;
  }

  return poundsFromTenThousandths(total);
}

/** The price of one unit of a pack, to the ten-thousandth, for showing next to a price being typed. */
export function previewEach(packPrice: string, packSize: string): string | null {
  const price = tenThousandths(packPrice);
  const size = /^(\d{1,9})(?:\.(\d{1,3}))?$/u.exec(packSize.trim());

  if (price === null || size === null) return null;

  const thousandths = BigInt(size[1] ?? "0") * 1_000n + BigInt((size[2] ?? "").padEnd(3, "0"));

  if (thousandths <= 0n) return null;

  return poundsFromTenThousandths((price * 1_000n + thousandths / 2n) / thousandths);
}

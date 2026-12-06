/** Longest code the server accepts. */
const MAX_CODE_LENGTH = 32;
const PREFIX = "MAP-";

/**
 * Makes a map's code out of its name, so creating a map needs one thing typed.
 * "Main stockroom" becomes MAP-MAIN-STOCKROOM, and a clash with an existing code
 * gets -2, -3 and so on rather than an error the person cannot act on.
 */
export function mapCodeFor(name: string, takenCodes: readonly string[]): string {
  const slug = name
    .normalize("NFKD")
    .replaceAll(/[̀-ͯ]/gu, "")
    .toUpperCase()
    .replaceAll(/[^A-Z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
  const taken = new Set(takenCodes.map((code) => code.toUpperCase()));
  const fit = (suffix: string): string =>
    `${PREFIX}${slug.slice(0, MAX_CODE_LENGTH - PREFIX.length - suffix.length).replaceAll(/-+$/gu, "")}${suffix}`;

  const base = slug.length === 0 ? `${PREFIX}NEW` : fit("");
  if (!taken.has(base)) return base;
  for (let attempt = 2; ; attempt += 1) {
    const candidate =
      slug.length === 0 ? `${PREFIX}NEW-${String(attempt)}` : fit(`-${String(attempt)}`);
    if (!taken.has(candidate)) return candidate;
  }
}

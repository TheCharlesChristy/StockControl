/*
 * A header value can only carry Latin-1, and Node throws when `setHeader` is
 * given anything above U+00FF. An uploaded file called "boiler 🔥.png" used to
 * turn every later download of that image into a 500, for as long as the row
 * existed. The name is therefore sent twice: a plain ASCII fallback for old
 * clients, and the RFC 8187 `filename*` form that carries the real name
 * percent-encoded.
 */
export const inlineDisposition = (fileName: string): string => {
  const fallback = [...fileName]
    .map((character) => (/^[\x20-\x7e]$/u.test(character) ? character : "_"))
    .join("")
    .replaceAll(/[\u0022\u005c;%]/gu, "_");

  const encoded = encodeURIComponent(fileName).replaceAll(
    /['()*]/gu,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

  return `inline; filename="${fallback}"; filename*=UTF-8''${encoded}`;
};

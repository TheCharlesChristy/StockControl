/**
 * Turns the bytes of a chosen CSV file into text. `File.text()` reads UTF-8 and
 * nothing else, and Excel's plain "CSV (Comma delimited)" on Windows saves
 * Windows-1252, so every é and £ in a parts list became a replacement
 * character that then sailed through the preview. A file that is not valid
 * UTF-8 is read as Windows-1252 instead, which is what that Excel option
 * writes; "Unicode Text" files announce UTF-16 with a byte-order mark.
 */
export function decodeCsvBytes(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);

  if (view[0] === 0xff && view[1] === 0xfe) return new TextDecoder("utf-16le").decode(view);
  if (view[0] === 0xfe && view[1] === 0xff) return new TextDecoder("utf-16be").decode(view);

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(view);
  } catch {
    return new TextDecoder("windows-1252").decode(view);
  }
}

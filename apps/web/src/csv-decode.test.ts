import { describe, expect, it } from "vitest";

import { decodeCsvBytes } from "./csv-decode";

const bytesOf = (values: readonly number[]): ArrayBuffer => new Uint8Array(values).buffer;

describe("reading a chosen CSV file", () => {
  it("reads UTF-8, with or without a byte-order mark", () => {
    const utf8 = [...new TextEncoder().encode("name\nCafé £5")];

    expect(decodeCsvBytes(bytesOf(utf8))).toBe("name\nCafé £5");
    expect(decodeCsvBytes(bytesOf([0xef, 0xbb, 0xbf, ...utf8]))).toBe("name\nCafé £5");
  });

  /*
   * Excel on Windows saves "CSV (Comma delimited)" as Windows-1252. Read as
   * UTF-8 the é and £ became replacement characters that passed the preview.
   */
  it("reads an Excel Windows-1252 file instead of turning accents into replacement characters", () => {
    const text = decodeCsvBytes(bytesOf([0x43, 0x61, 0x66, 0xe9, 0x20, 0xa3, 0x35]));

    expect(text).toBe("Café £5");
    expect(text).not.toContain("�");
  });

  it("reads the UTF-16 that Excel's Unicode Text option writes", () => {
    const little = [0xff, 0xfe, 0x43, 0x00, 0xe9, 0x00];
    const big = [0xfe, 0xff, 0x00, 0x43, 0x00, 0xe9];

    expect(decodeCsvBytes(bytesOf(little))).toBe("Cé");
    expect(decodeCsvBytes(bytesOf(big))).toBe("Cé");
  });
});

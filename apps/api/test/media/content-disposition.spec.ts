import { describe, expect, it } from "vitest";

import { attachmentDisposition, inlineDisposition } from "../../src/media/content-disposition";

describe("the disposition header for a stored image", () => {
  it("keeps an ordinary name readable", () => {
    expect(inlineDisposition("boiler.png")).toBe(
      `inline; filename="boiler.png"; filename*=UTF-8''boiler.png`,
    );
  });

  // Failure mode: a name with an emoji made Node throw when setting the header,
  // so every download of that image was a 500.
  it("carries a name Node would refuse in a header, without throwing", () => {
    const value = inlineDisposition("boiler 🔥 café.png");

    expect(value).toContain(`filename="boiler _ caf_.png"`);
    expect(value).toContain("filename*=UTF-8''boiler%20%F0%9F%94%A5%20caf%C3%A9.png");
    expect([...value].every((character) => character.charCodeAt(0) <= 0xff)).toBe(true);
  });

  it("cannot be used to end the quoted name or add a parameter", () => {
    const value = inlineDisposition('a";x=y\\b.png');

    expect(value.startsWith('inline; filename="a__x=y_b.png"')).toBe(true);
    expect(value.match(/"/gu)).toHaveLength(2);
  });
});

describe("the disposition header for a stored PDF", () => {
  it("makes the browser download it, with the same safe name", () => {
    expect(attachmentDisposition("invoice 🔥.pdf")).toBe(
      `attachment; filename="invoice _.pdf"; filename*=UTF-8''invoice%20%F0%9F%94%A5.pdf`,
    );
  });
});

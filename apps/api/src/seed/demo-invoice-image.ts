import { deflateSync } from "node:zlib";

/*
 * A plain PNG that looks like a printed page: white, with grey bars where text
 * and a table would be. The invoice screen only needs a real image to show and
 * store; the figures are typed in separately, so this never needs text.
 */
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

const crc32 = (bytes: Uint8Array): number => {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
};

const chunk = (type: string, data: Uint8Array): Buffer => {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};

export function demoInvoicePng(): Buffer {
  const width = 600;
  const height = 800;
  const raw = Buffer.alloc((width * 3 + 1) * height, 255);

  const paint = (x0: number, y0: number, w: number, h: number, shade: number): void => {
    for (let y = y0; y < y0 + h && y < height; y += 1) {
      for (let x = x0; x < x0 + w && x < width; x += 1) {
        const at = y * (width * 3 + 1) + 1 + x * 3;
        raw[at] = shade;
        raw[at + 1] = shade;
        raw[at + 2] = shade;
      }
    }
  };

  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 3 + 1)] = 0;
  }
  paint(40, 40, 220, 28, 60);
  paint(40, 90, 160, 12, 150);
  paint(40, 112, 200, 12, 150);
  paint(380, 90, 180, 12, 150);
  paint(380, 112, 180, 12, 150);
  paint(40, 200, 520, 24, 200);
  for (let row = 0; row < 7; row += 1) {
    paint(40, 250 + row * 36, 300, 12, 120);
    paint(380, 250 + row * 36, 60, 12, 120);
    paint(480, 250 + row * 36, 80, 12, 120);
  }
  paint(380, 560, 180, 16, 60);

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

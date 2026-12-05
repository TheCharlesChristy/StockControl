/*
 * How embeddings are stored: versioned half-precision (float16) `bytea`, which
 * halves the bytes held for the whole index and costs nothing a cosine
 * comparison would notice. The comparison itself, and the decision about what a
 * similarity means, live in `matchVisual` (packages/modules/stock-capture).
 *
 * Loading the index lives in visual-index-store.ts: that half needs a real
 * PostgreSQL to mean anything and is proved against one rather than mocked.
 */

/**
 * Half-precision (IEEE 754 binary16) decode. Embeddings are stored as
 * versioned float16 `bytea` — full precision is not needed for a cosine
 * comparison and halves the bytes held in memory for the whole index.
 */
const decodeFloat16 = (half: number): number => {
  const sign = (half & 0x8000) !== 0 ? -1 : 1;
  const exponent = (half >> 10) & 0x1f;
  const fraction = half & 0x3ff;

  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 0x1f) return fraction !== 0 ? Number.NaN : sign * Infinity;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
};

/** Numpy's `.tobytes()` uses the platform's native order, little-endian on
 * every architecture this pipeline deploys to. Exported for
 * visual-index-store.ts, the only other caller. */
export const decodeFloat16Buffer = (buffer: Buffer): Float32Array => {
  const count = Math.floor(buffer.length / 2);
  const vector = new Float32Array(count);
  for (let index = 0; index < count; index += 1) {
    vector[index] = decodeFloat16(buffer.readUInt16LE(index * 2));
  }
  return vector;
};

/**
 * The inverse of `decodeFloat16`, round-to-nearest. A comparison embedding
 * does not need better than half-precision, which is the entire reason it is
 * stored this way rather than as `float32`.
 */
const encodeFloat16 = (value: number): number => {
  if (Number.isNaN(value)) return 0x7e00;

  const sign = value < 0 || Object.is(value, -0) ? 0x8000 : 0;
  const absolute = Math.abs(value);

  if (absolute === 0) return sign;
  if (!Number.isFinite(absolute) || absolute >= 65_520) return sign | 0x7c00;

  const exponent = Math.floor(Math.log2(absolute));

  // Subnormal: below the smallest normal exponent, there is no implicit
  // leading 1, so the whole value is carried in the fraction bits.
  if (exponent < -14) {
    return sign | (Math.round(absolute / 2 ** -24) & 0x3ff);
  }

  let fraction = Math.round((absolute / 2 ** exponent - 1) * 1024);
  let normalisedExponent = exponent;
  if (fraction === 1024) {
    // The rounding carry this reverses can reach exponent 15 (from 14) but
    // never past it: the guard above already routes anything within
    // rounding distance of overflowing exponent 15 itself to infinity.
    fraction = 0;
    normalisedExponent += 1;
  }

  return sign | ((normalisedExponent + 15) << 10) | fraction;
};

/** Encodes a query vector the same way `decodeFloat16Buffer` reads one back,
 * so a newly built exemplar's embedding is comparable to every other. */
export const encodeFloat16Buffer = (vector: Float32Array | readonly number[]): Buffer => {
  const buffer = Buffer.alloc(vector.length * 2);
  for (let index = 0; index < vector.length; index += 1) {
    // index is within [0, vector.length) by construction of the loop bound.
    buffer.writeUInt16LE(encodeFloat16(vector[index]!), index * 2);
  }
  return buffer;
};

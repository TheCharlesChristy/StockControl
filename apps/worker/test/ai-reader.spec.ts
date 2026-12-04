import { describe, expect, it, vi } from "vitest";

import type { AiClient, AiRequest, AiResponse } from "@stockcontrol/platform-ai";

import {
  AiReadingInvalidError,
  parseReading,
  readPhotos,
  sanitiseForPrompt,
} from "../src/recognition/ai-reader";

const catalogue = [
  { itemId: "item-a", name: "Copper elbow 22mm", partNumber: "EL-22" },
  { itemId: "item-b", name: "Isolating valve 15mm", partNumber: null },
];

const full = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  photographs: [
    {
      photograph: 1,
      textLines: ["HONEYWELL", "W7752E2004"],
      codes: ["5023226600023"],
      category: "Controller",
    },
  ],
  identified: true,
  catalogueNumber: null,
  manufacturer: "Honeywell",
  name: "Excel 10 Fan Coil Controller",
  partNumber: "W7752E2004",
  barcode: null,
  variantAttributes: [{ label: "voltage", value: "230 V" }],
  evidencePhotographs: [1],
  ...overrides,
});

describe("sanitising text for the prompt", () => {
  it("strips control characters, flattens whitespace and bounds the length", () => {
    expect(sanitiseForPrompt("a\u0000b\n\n c", 50)).toBe("ab c");
    expect(sanitiseForPrompt("abcdef", 3)).toBe("abc");
  });
});

describe("parsing the model's answer", () => {
  it("maps photograph numbers back to the real image ordinals", () => {
    const result = parseReading(
      full({ photographs: [{ photograph: 2, textLines: ["x"], codes: [], category: null }] }),
      [4, 7],
      catalogue,
    );

    expect(result.photos).toEqual([
      { imageOrdinal: 7, textLines: ["x"], codes: [], category: null },
    ]);
  });

  it("reads an identified external item with its attributes and the photographs that show it", () => {
    const result = parseReading(full(), [3], catalogue);

    expect(result.proposal).toEqual({
      kind: "ExternalIdentity",
      manufacturer: "Honeywell",
      name: "Excel 10 Fan Coil Controller",
      partNumber: "W7752E2004",
      barcode: null,
      variantAttributes: [{ label: "voltage", value: "230 V" }],
      evidenceImageOrdinals: [3],
    });
  });

  it("names a stocked item only by a number that was offered", () => {
    expect(parseReading(full({ catalogueNumber: 2 }), [1], catalogue).proposal).toEqual({
      kind: "InternalCandidate",
      candidateId: "item-b",
      evidenceImageOrdinals: [1],
    });
    expect(() => parseReading(full({ catalogueNumber: 3 }), [1], catalogue)).toThrow(
      AiReadingInvalidError,
    );
    expect(() => parseReading(full({ catalogueNumber: 0 }), [1], catalogue)).toThrow(
      AiReadingInvalidError,
    );
    expect(() => parseReading(full({ catalogueNumber: 1.5 }), [1], catalogue)).toThrow(
      AiReadingInvalidError,
    );
  });

  it("treats not identified as unknown, and refuses a contradictory answer", () => {
    expect(parseReading(full({ identified: false }), [1], catalogue).proposal).toEqual({
      kind: "Unknown",
    });
    expect(() =>
      parseReading(full({ identified: false, catalogueNumber: 1 }), [1], catalogue),
    ).toThrow(AiReadingInvalidError);
  });

  it("falls back to brand and part number, or the barcode, when the name is blank", () => {
    expect(parseReading(full({ name: "" }), [1], catalogue).proposal).toMatchObject({
      name: "Honeywell W7752E2004",
    });
    expect(
      parseReading(
        full({ name: "", manufacturer: null, partNumber: null, barcode: "5023226600023" }),
        [1],
        catalogue,
      ).proposal,
    ).toMatchObject({ name: "5023226600023", barcode: "5023226600023" });
    expect(() =>
      parseReading(
        full({ name: "", manufacturer: null, partNumber: null, barcode: null }),
        [1],
        catalogue,
      ),
    ).toThrow(AiReadingInvalidError);
  });

  it("drops malformed photographs, duplicates and attributes rather than guessing", () => {
    const result = parseReading(
      full({
        photographs: [
          "junk",
          { photograph: "1" },
          { photograph: 9, textLines: [], codes: [], category: null },
          { photograph: 1, textLines: ["one", 5, ""], codes: [], category: "  " },
          { photograph: 1, textLines: ["again"], codes: [], category: null },
        ],
        variantAttributes: ["junk", { label: "", value: "x" }, { label: "size", value: "22mm" }],
        evidencePhotographs: [1, "2", 9, 1.5],
      }),
      [5],
      catalogue,
    );

    expect(result.photos).toEqual([
      { imageOrdinal: 5, textLines: ["one"], codes: [], category: null },
    ]);
    expect(result.proposal).toMatchObject({
      variantAttributes: [{ label: "size", value: "22mm" }],
      evidenceImageOrdinals: [5],
    });
  });

  it("handles missing optional lists", () => {
    const result = parseReading(
      full({ variantAttributes: "none", evidencePhotographs: undefined }),
      [1],
      catalogue,
    );
    expect(result.proposal).toMatchObject({ variantAttributes: [], evidenceImageOrdinals: [] });
  });

  it.each([null, "text", [], {}, { photographs: "x" }])("rejects %j", (raw) => {
    expect(() => parseReading(raw, [1], catalogue)).toThrow(AiReadingInvalidError);
  });
});

const answer = (text: string | null): AiResponse => ({
  text,
  toolCalls: [],
  finishReason: "stop",
  usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 },
  estimatedCostMicroUsd: 1,
  priced: true,
});

const clientReturning = (
  text: string | null,
): {
  client: AiClient;
  complete: ReturnType<typeof vi.fn<(request: AiRequest) => Promise<AiResponse>>>;
} => {
  const complete = vi
    .fn<(request: AiRequest) => Promise<AiResponse>>()
    .mockResolvedValue(answer(text));
  return { client: { complete } as unknown as AiClient, complete };
};

const userContent = (request: AiRequest | undefined): { type: string; text?: string }[] =>
  (request?.messages[1] as unknown as { content: { type: string; text?: string }[] }).content;

describe("reading photographs with the provider", () => {
  const input = {
    images: [
      { ordinal: 1, base64: "AAAA", mediaType: "image/jpeg" },
      { ordinal: 2, base64: "BBBB", mediaType: "image/webp" },
    ],
    catalogue,
    localCodes: ["5012345678900"],
    actorUserId: "user-1",
  };

  // One press is one call, and the person who pressed is who the spend is
  // recorded against.
  it("makes exactly one call over every photograph, recorded against the person", async () => {
    const { client, complete } = clientReturning(JSON.stringify(full()));

    const result = await readPhotos(client, input);

    expect(complete).toHaveBeenCalledTimes(1);
    const request = complete.mock.calls[0]?.[0];
    expect(request).toMatchObject({ feature: "stock_capture_identify", actorUserId: "user-1" });
    const content = (
      request?.messages[1] as unknown as { content: { type: string; text?: string }[] }
    ).content;
    expect(content.map((part) => part.type)).toEqual([
      "text",
      "text",
      "image_url",
      "text",
      "image_url",
    ]);
    const evidence = JSON.parse((content[0]?.text ?? "").replace("Evidence: ", "")) as {
      codesAlreadyScanned: string[];
      catalogue: { n: number; name: string }[];
    };
    expect(evidence.codesAlreadyScanned).toEqual(["5012345678900"]);
    expect(evidence.catalogue[1]).toMatchObject({ n: 2, name: "Isolating valve 15mm" });
    expect(result.proposal.kind).toBe("ExternalIdentity");
  });

  it("does not try again when the answer is not JSON", async () => {
    const { client, complete } = clientReturning("not json");
    await expect(readPhotos(client, input)).rejects.toBeInstanceOf(AiReadingInvalidError);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("rejects an empty answer", async () => {
    const { client } = clientReturning(null);
    await expect(readPhotos(client, input)).rejects.toBeInstanceOf(AiReadingInvalidError);
  });

  it("sends at most five photographs", async () => {
    const { client, complete } = clientReturning(JSON.stringify(full()));
    await readPhotos(client, {
      ...input,
      images: Array.from({ length: 7 }, (_, index) => ({
        ordinal: index + 1,
        base64: "AAAA",
        mediaType: "image/jpeg",
      })),
    });
    const content = (
      complete.mock.calls[0]?.[0].messages[1] as unknown as { content: { type: string }[] }
    ).content;
    expect(content.filter((part) => part.type === "image_url")).toHaveLength(5);
  });

  it("bounds how much of the catalogue is offered", async () => {
    const { client, complete } = clientReturning(JSON.stringify(full()));
    await readPhotos(client, {
      ...input,
      catalogue: Array.from({ length: 700 }, (_, index) => ({
        itemId: `i${String(index)}`,
        name: `Item ${String(index)}`,
        partNumber: null,
      })),
    });
    const content = (
      complete.mock.calls[0]?.[0].messages[1] as unknown as { content: { text?: string }[] }
    ).content;
    const evidence = JSON.parse((content[0]?.text ?? "").replace("Evidence: ", "")) as {
      catalogue: unknown[];
    };
    expect(evidence.catalogue).toHaveLength(600);
  });
});

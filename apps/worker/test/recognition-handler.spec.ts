import type { LocalBarcodeObservation } from "@stockcontrol/contracts";
import { describe, expect, it } from "vitest";

import type { AiReading } from "../src/recognition/ai-reader";
import {
  aggregateIdentifiers,
  suggestedDraftFromEvidence,
} from "../src/recognition/recognition-handler";

const reading = (overrides: Partial<AiReading> = {}): AiReading => ({
  photos: [],
  proposal: { kind: "Unknown" },
  ...overrides,
});

const browserCode: LocalBarcodeObservation = {
  value: "5012345678900",
  symbology: "EAN-13",
  imageOrdinal: 1,
  readerVersion: "browser-reader",
};

describe("aggregateIdentifiers", () => {
  it("takes a browser scan as a validated lookup code", () => {
    const result = aggregateIdentifiers(null, [browserCode]);

    expect(result.barcodeLikeCandidates).toContain("5012345678900");
    expect(result.validatedGtin).toBe("05012345678900");
  });

  it("uses what the model identified as the name, brand and part number to look up", () => {
    const result = aggregateIdentifiers(
      reading({
        proposal: {
          kind: "ExternalIdentity",
          manufacturer: "Honeywell",
          name: "Excel 10 Fan Coil Controller",
          partNumber: "W7752E2004",
          barcode: null,
          variantAttributes: [],
          evidenceImageOrdinals: [1],
        },
      }),
      [],
    );

    expect(result).toMatchObject({
      manufacturerTokens: ["Honeywell"],
      nameFragments: ["Excel 10 Fan Coil Controller"],
      partNumberCandidates: ["W7752E2004"],
      validatedGtin: null,
    });
  });

  // A model can misread digits off a pack. Only a code whose check digit works
  // counts as a GTIN; the rest is kept as a lookup string that, if wrong, finds
  // nothing.
  it("counts a code the model read as a GTIN only when its check digit is right", () => {
    const good = aggregateIdentifiers(
      reading({
        photos: [{ imageOrdinal: 1, textLines: [], codes: ["5012345678900"], category: null }],
      }),
      [],
    );
    const bad = aggregateIdentifiers(
      reading({
        photos: [
          { imageOrdinal: 1, textLines: [], codes: ["5012345678901", "AB"], category: null },
        ],
      }),
      [],
    );

    expect(good.validatedGtin).toBe("05012345678900");
    expect(bad.validatedGtin).toBeNull();
    expect(bad.barcodeLikeCandidates).toEqual(["5012345678901"]);
  });

  it("finds nothing when nothing was read and nothing scanned", () => {
    expect(aggregateIdentifiers(null, [])).toEqual({
      barcodeLikeCandidates: [],
      partNumberCandidates: [],
      nameFragments: [],
      manufacturerTokens: [],
      validatedGtin: null,
    });
  });

  it("reads a barcode the model attached to its identity", () => {
    const result = aggregateIdentifiers(
      reading({
        proposal: {
          kind: "ExternalIdentity",
          manufacturer: null,
          name: "Thing",
          partNumber: null,
          barcode: "5012345678900",
          variantAttributes: [],
          evidenceImageOrdinals: [],
        },
      }),
      [],
    );
    expect(result.validatedGtin).toBe("05012345678900");
  });
});

describe("suggestedDraftFromEvidence", () => {
  const empty = {
    barcodeLikeCandidates: [],
    partNumberCandidates: [],
    nameFragments: [],
    manufacturerTokens: [],
    validatedGtin: null,
  };

  it("preserves what was read for the editable form when there is no catalogue match", () => {
    const result = suggestedDraftFromEvidence(
      {
        barcodeLikeCandidates: ["5023226600023"],
        partNumberCandidates: ["W7752E2004"],
        nameFragments: ["Excel 10 Fan Coil Controller"],
        manufacturerTokens: ["Honeywell"],
        validatedGtin: "5023226600023",
      },
      {
        kind: "ExternalIdentity",
        manufacturer: "Honeywell",
        name: "Excel 10 Fan Coil Controller",
        partNumber: "W7752E2004",
        barcode: null,
        variantAttributes: [{ label: "voltage", value: "230 V" }],
        evidenceImageOrdinals: [1],
      },
      [],
    );

    expect(result).toEqual({
      manufacturer: "Honeywell",
      name: "Excel 10 Fan Coil Controller",
      partNumber: "W7752E2004",
      barcode: "5023226600023",
      unit: null,
      variantAttributes: [{ label: "voltage", value: "230 V" }],
    });
  });

  it("falls back to a scanned code when that is all there is", () => {
    expect(suggestedDraftFromEvidence(empty, null, [browserCode])).toMatchObject({
      name: "",
      barcode: "5012345678900",
    });
  });

  it("returns no draft when nothing usable was found", () => {
    expect(suggestedDraftFromEvidence(empty, { kind: "Unknown" }, [])).toBeNull();
  });
});

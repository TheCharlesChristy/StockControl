import type {
  ConfidenceBand,
  RecognitionCandidateView,
  RecognitionSessionView,
} from "@stockcontrol/contracts";
import { describe, expect, it } from "vitest";

import { testItemDetail } from "../../test/fake-api";
import { alternativesFor, draftFor, proposalFor, selectionForReviewSuggestion } from "./selection";

const candidate = (
  overrides: Partial<RecognitionCandidateView> & Pick<RecognitionCandidateView, "id" | "rank">,
): RecognitionCandidateView => ({
  kind: "ExternalDraft",
  confidence: "Possible",
  item: null,
  identity: {
    manufacturer: null,
    name: "Copper elbow 15mm",
    partNumber: "CE15",
    barcode: null,
    unit: null,
    variantAttributes: [],
  },
  selectable: true,
  evidence: [],
  ...overrides,
});

const session = (
  candidates: readonly RecognitionCandidateView[],
  extra: Partial<RecognitionSessionView> = {},
): RecognitionSessionView => ({
  id: "s1",
  status: "ReviewReady",
  photoCount: 1,
  createdAt: "2026-12-05T10:00:00Z",
  expiresAt: "2026-12-06T10:00:00Z",
  committedItemId: null,
  failureCode: null,
  batchId: "b1",
  photos: [],
  detectedBarcodes: [],
  candidates,
  suggestedDraft: null,
  stageReports: [],
  recommendManualEntry: false,
  ...extra,
});

const internal = (id: string, rank: number, confidence: ConfidenceBand): RecognitionCandidateView =>
  candidate({
    id,
    rank,
    kind: "InternalItem",
    confidence,
    item: { ...testItemDetail, id: `item-${id}`, name: `Item ${id}` },
  });

describe("what a finished reading proposes", () => {
  /*
   * The pipeline's single photo reading is capped at Possible, so this is the
   * case every photographed item is in. It must be a proposal that waits for a
   * yes, not one that quietly becomes stock.
   */
  it("asks for a yes on a Possible match", () => {
    const proposal = proposalFor(session([candidate({ id: "c1", rank: 1 })]));
    expect(proposal).toMatchObject({ needsCheck: true, source: "Recogniser" });
    expect(proposal?.selection).toMatchObject({
      kind: "NewItem",
      name: "Copper elbow 15mm",
      unit: "each",
    });
  });

  it("takes a Strong match as settled", () => {
    expect(
      proposalFor(session([candidate({ id: "c1", rank: 1, confidence: "Strong" })])),
    ).toMatchObject({
      needsCheck: false,
    });
  });

  /*
   * A Weak "new item" is a category word such as "Fitting". Offering to create
   * it would be offering junk, so a photograph that only produced one ends as
   * "could not tell".
   */
  it("does not propose, or offer, a Weak new item", () => {
    const only = session([candidate({ id: "c1", rank: 1, confidence: "Weak" })]);
    expect(proposalFor(only)).toBeNull();
    expect(alternativesFor(only)).toEqual([]);
  });

  it("still offers a Weak catalogue item as something it might be, but never as the answer", () => {
    const weak = session([internal("a", 1, "Weak")]);
    expect(proposalFor(weak)).toBeNull();
    expect(alternativesFor(weak).map((entry) => entry.selection)).toHaveLength(1);
  });

  it("prefers the best-ranked candidate that is not Weak", () => {
    const proposal = proposalFor(session([internal("a", 1, "Weak"), internal("b", 2, "Possible")]));
    expect(proposal?.selection).toMatchObject({ kind: "ExistingItem", itemId: "item-b" });
  });

  it("does not offer an archived catalogue item at all", () => {
    expect(alternativesFor(session([candidate({ id: "x", rank: 1, selectable: false })]))).toEqual(
      [],
    );
  });
});

describe("an Assistant suggestion", () => {
  it("outranks the recogniser but still waits for a yes", () => {
    const proposal = proposalFor(
      session([internal("a", 1, "Strong")], {
        reviewSuggestion: { name: "Brass tee 15mm", unit: "each" },
      }),
    );
    expect(proposal).toMatchObject({ needsCheck: true, source: "Assistant" });
    expect(proposal?.selection).toMatchObject({ kind: "NewItem", name: "Brass tee 15mm" });
  });

  it("is read against today's candidates, so an item archived since is not proposed", () => {
    expect(
      selectionForReviewSuggestion(
        session([candidate({ id: "gone", rank: 1, selectable: false })], {
          reviewSuggestion: { candidateId: "gone" },
        }),
      ),
    ).toBeNull();
  });

  it("falls back to the recogniser's own words for fields it left out", () => {
    const selection = selectionForReviewSuggestion(
      session([], {
        suggestedDraft: {
          manufacturer: "Yorkshire",
          name: "Copper elbow",
          partNumber: "CE15",
          barcode: null,
          unit: "each",
          variantAttributes: [],
        },
        reviewSuggestion: { unit: "box" },
      }),
    );
    expect(selection).toMatchObject({
      name: "Yorkshire Copper elbow",
      unit: "box",
      partNumber: "CE15",
    });
  });
});

describe("the draft a typed name starts from", () => {
  it("is empty when there is nothing recognised", () => {
    expect(draftFor(null)).toBeNull();
    expect(draftFor(session([]))).toBeNull();
  });

  it("does not repeat the brand when the name already has it", () => {
    const draft = draftFor(
      session([], {
        suggestedDraft: {
          manufacturer: "Yorkshire",
          name: "Yorkshire elbow",
          partNumber: null,
          barcode: "123",
          unit: null,
          variantAttributes: [],
        },
        detectedBarcodes: [{ value: "999", symbology: "EAN-13", imageOrdinal: 1 }],
      }),
    );
    expect(draft).toMatchObject({ name: "Yorkshire elbow", barcode: "123", unit: "each" });
  });
});

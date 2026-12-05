import type {
  ConfidenceBand,
  RecognitionCandidateView,
  RecognitionSessionView,
} from "@stockcontrol/contracts";

/*
 * What a line on the Goods in list will become when it is added to stock.
 *
 * This is a proposal, never authority: the commit sends an id for an existing
 * item, or the fields of a new one, and the server re-derives everything else.
 * The extra fields on `ExistingItem` are for the list to say what it is about
 * to do; the commit does not send them.
 */
export type ReceiptSelection =
  | {
      readonly kind: "ExistingItem";
      readonly itemId: string;
      readonly candidateId: string | null;
      readonly label: string;
      readonly reference: string;
      readonly unit: string;
      readonly onHand: string;
    }
  | {
      readonly kind: "NewItem";
      readonly candidateId: string | null;
      readonly reference: string | null;
      readonly name: string;
      readonly unit: string;
      readonly barcode: string | null;
      readonly partNumber: string | null;
    };

/** What a new item is counted in when nothing said otherwise. A guess a person
 *  can change is better than a field they must fill before anything moves. */
export const DEFAULT_UNIT = "each";

/** An item the catalogue already holds, as a line will show and commit it. */
export const selectionForItem = (item: {
  readonly id: string;
  readonly name: string;
  readonly reference: string;
  readonly unit: string;
  readonly onHand: string;
}): ReceiptSelection => ({
  kind: "ExistingItem",
  itemId: item.id,
  candidateId: null,
  label: item.name,
  reference: item.reference,
  unit: item.unit,
  onHand: item.onHand,
});

export const selectionName = (selection: ReceiptSelection): string =>
  selection.kind === "ExistingItem" ? selection.label : selection.name;

export const selectionFor = (
  candidate: RecognitionCandidateView,
  detectedBarcode: string | null,
): ReceiptSelection | null => {
  if (!candidate.selectable) return null;

  if (candidate.kind === "InternalItem" && candidate.item !== null) {
    return {
      kind: "ExistingItem",
      itemId: candidate.item.id,
      candidateId: candidate.id,
      label: candidate.item.name,
      reference: candidate.item.reference,
      unit: candidate.item.unit,
      onHand: candidate.item.onHand,
    };
  }

  if (candidate.kind === "ExternalDraft") {
    return {
      kind: "NewItem",
      candidateId: candidate.id,
      reference: null,
      name: candidate.identity.name,
      unit: candidate.identity.unit ?? DEFAULT_UNIT,
      barcode: candidate.identity.barcode ?? detectedBarcode,
      partNumber: candidate.identity.partNumber,
    };
  }

  return null;
};

/** The recogniser's best editable draft, for when nothing ranked as a candidate. */
export const selectionForSuggestedDraft = (
  session: RecognitionSessionView,
  detectedBarcode: string | null,
): Extract<ReceiptSelection, { kind: "NewItem" }> | null => {
  const draft = session.suggestedDraft;
  if (draft === null) return null;
  const manufacturer = draft.manufacturer?.trim() ?? "";
  const recognisedName = draft.name.trim();
  const name =
    manufacturer !== "" &&
    !recognisedName.toLocaleLowerCase().includes(manufacturer.toLocaleLowerCase())
      ? `${manufacturer} ${recognisedName}`.trim()
      : recognisedName || manufacturer;
  if (name === "") return null;

  return {
    kind: "NewItem",
    candidateId: null,
    reference: null,
    name,
    unit: draft.unit ?? DEFAULT_UNIT,
    barcode: draft.barcode ?? detectedBarcode,
    partNumber: draft.partNumber,
  };
};

/** The match an Assistant suggestion points at, read against today's catalogue
 *  because an item can be archived after it was suggested. */
export const selectionForReviewSuggestion = (
  session: RecognitionSessionView,
): ReceiptSelection | null => {
  const suggestion = session.reviewSuggestion;
  if (suggestion === undefined) return null;
  const barcode = session.detectedBarcodes[0]?.value ?? null;

  if ("candidateId" in suggestion) {
    const candidate = session.candidates.find(({ id }) => id === suggestion.candidateId);
    return candidate === undefined ? null : selectionFor(candidate, barcode);
  }

  const recognised = selectionForSuggestedDraft(session, barcode);
  const name = suggestion.name ?? recognised?.name ?? "";
  if (name.trim() === "") return null;
  return {
    kind: "NewItem",
    candidateId: null,
    reference: null,
    name,
    unit: suggestion.unit ?? recognised?.unit ?? DEFAULT_UNIT,
    barcode: suggestion.barcode ?? recognised?.barcode ?? barcode,
    partNumber: suggestion.partNumber ?? recognised?.partNumber ?? null,
  };
};

export interface Alternative {
  readonly key: string;
  readonly selection: ReceiptSelection;
  readonly band: ConfidenceBand;
}

/** At most this many other guesses are offered. More is a form in disguise. */
export const MAX_ALTERNATIVES = 3;

/**
 * Which confidence bands are taken as settled without anyone saying yes.
 *
 * Only Strong, and in practice that is rare: the pipeline's single photo
 * reading is capped at Possible by design, because a model looking at a
 * photograph is exactly the evidence that cannot tell two sizes of the same
 * fitting apart. So a photographed item normally needs a person's yes, and the
 * list gives them one press to say it for the whole delivery. If that is ever
 * judged too cautious, this is the one line to widen.
 */
const SETTLED_BANDS: ReadonlySet<ConfidenceBand> = new Set<ConfidenceBand>(["Strong"]);

/**
 * Other things it might be, best first. A Weak guess is only worth showing if
 * it is a real catalogue item: a Weak "new item" is a category word such as
 * "Fitting", and offering to create that would be offering junk.
 */
export const alternativesFor = (session: RecognitionSessionView): readonly Alternative[] => {
  const barcode = session.detectedBarcodes[0]?.value ?? null;
  const out: Alternative[] = [];
  for (const candidate of [...session.candidates].sort((a, b) => a.rank - b.rank)) {
    if (candidate.confidence === "Weak" && candidate.kind !== "InternalItem") continue;
    const selection = selectionFor(candidate, barcode);
    if (selection !== null) out.push({ key: candidate.id, selection, band: candidate.confidence });
  }
  return out;
};

export interface Proposal {
  readonly selection: ReceiptSelection;
  /** Whether a person has to say yes to it before it can be added. */
  readonly needsCheck: boolean;
  readonly source: "Assistant" | "Recogniser";
}

/**
 * What a finished session proposes, if anything.
 *
 * A Weak guess is not a proposal, so a photograph the model could not read
 * ends as "could not tell" and not as a confident-looking line to be waved
 * through. An Assistant suggestion was made by somebody who had looked at the
 * photograph and the person asked for it, but it is still a suggestion until it
 * is added.
 */
export const proposalFor = (session: RecognitionSessionView): Proposal | null => {
  const suggested = selectionForReviewSuggestion(session);
  if (suggested !== null) return { selection: suggested, needsCheck: true, source: "Assistant" };

  const best = alternativesFor(session).find((alternative) => alternative.band !== "Weak");
  return best === undefined
    ? null
    : {
        selection: best.selection,
        needsCheck: !SETTLED_BANDS.has(best.band),
        source: "Recogniser",
      };
};

/** The recogniser's editable draft, to start the name from when it had no firm answer. */
export const draftFor = (
  session: RecognitionSessionView | null,
): Extract<ReceiptSelection, { kind: "NewItem" }> | null =>
  session === null
    ? null
    : selectionForSuggestedDraft(session, session.detectedBarcodes[0]?.value ?? null);

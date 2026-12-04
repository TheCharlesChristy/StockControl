/**
 * AI features. Every one of them is a POST that a person sends by pressing a
 * button, and every response says what that press cost, because the person
 * paying is the one who should be able to see it. There is deliberately no
 * route that starts AI work from a GET, a page load or a background job.
 */

export const aiFeatures = [
  "stock_capture_identify",
  "delivery_note_scan",
  "job_parts_list",
  "reorder_summary",
  "ask_stock",
  "item_suggest",
  "duplicate_finder",
] as const;

export type AiFeature = (typeof aiFeatures)[number];

export interface AiStatusResponse {
  /** False when no provider has been configured; no AI button should be shown. */
  readonly enabled: boolean;
  readonly model: string | null;
  /** The host the application sends data to, shown so nobody is surprised where it goes. */
  readonly providerHost: string | null;
  readonly monthSpendUsd: number;
  /** Null when no monthly limit is set. */
  readonly monthlyLimitUsd: number | null;
  readonly limitReached: boolean;
}

/** What one button press cost. An estimate from a price card, never an invoice. */
export interface AiCostView {
  readonly estimatedCostUsd: number;
  /** False when the model's price is unknown, in which case the cost shown is 0 because it is unknown. */
  readonly priced: boolean;
  /** How many provider calls the press made. */
  readonly calls: number;
}

export interface AiImageInput {
  readonly mediaType: "image/jpeg" | "image/png";
  readonly base64: string;
}

export interface AiItemRef {
  readonly itemId: string;
  readonly reference: string;
  readonly name: string;
  readonly unit: string;
}

export const MAX_AI_IMAGES = 3;
export const MAX_AI_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_AI_TEXT_CHARACTERS = 2_000;

// ---- Delivery note -----------------------------------------------------

export interface DeliveryNoteScanRequest {
  readonly images: readonly AiImageInput[];
}

export interface DeliveryNoteLineView {
  readonly description: string;
  readonly quantity: number | null;
  readonly unit: string | null;
  readonly partNumber: string | null;
  /** The catalogue item this line most likely is, found by the server rather than guessed by the model. */
  readonly match: AiItemRef | null;
}

export interface DeliveryNoteScanResponse {
  readonly supplier: string | null;
  readonly reference: string | null;
  readonly lines: readonly DeliveryNoteLineView[];
  readonly cost: AiCostView;
}

// ---- Job parts ------------------------------------------------------------

export interface JobPartsRequest {
  readonly description: string;
}

export interface JobPartView extends AiItemRef {
  readonly quantity: number;
  readonly reason: string;
  /** Free to use now, across every location, after reservations. */
  readonly availableQuantity: number;
}

export interface JobPartsResponse {
  readonly summary: string;
  readonly parts: readonly JobPartView[];
  /** Things the job needs that are not in the catalogue. */
  readonly notInCatalogue: readonly string[];
  readonly cost: AiCostView;
}

// ---- Reorder --------------------------------------------------------------

export const reorderUrgencies = ["Now", "Soon", "Watch"] as const;
export type ReorderUrgency = (typeof reorderUrgencies)[number];

export interface ReorderSuggestionView extends AiItemRef {
  readonly onHand: number;
  readonly lowStockThreshold: number | null;
  readonly usedLast90Days: number;
  readonly suggestedQuantity: number;
  readonly urgency: ReorderUrgency;
  readonly reason: string;
}

export interface ReorderResponse {
  readonly summary: string;
  readonly suggestions: readonly ReorderSuggestionView[];
  readonly cost: AiCostView;
}

// ---- Ask your stock -------------------------------------------------------

export interface AskStockRequest {
  readonly question: string;
}

export interface AskStockResponse {
  readonly answer: string;
  readonly cost: AiCostView;
}

// ---- Catalogue tidy -------------------------------------------------------

export interface ItemSuggestionRequest {
  readonly itemId: string;
}

export interface ItemSuggestionResponse {
  readonly itemId: string;
  readonly current: {
    readonly name: string;
    readonly unit: string;
    readonly partNumber: string | null;
  };
  readonly suggested: {
    readonly name: string;
    readonly unit: string;
    readonly partNumber: string | null;
  };
  readonly reason: string;
  readonly cost: AiCostView;
}

export interface DuplicateItemView extends AiItemRef {
  readonly onHand: number;
}

export interface DuplicateGroupView {
  readonly items: readonly DuplicateItemView[];
  readonly reason: string;
}

export interface DuplicateFinderResponse {
  readonly groups: readonly DuplicateGroupView[];
  /** How many items were compared; the finder looks at the most recently used ones first. */
  readonly itemsCompared: number;
  readonly cost: AiCostView;
}

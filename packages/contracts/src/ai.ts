/**
 * AI use. Every paid call starts from a POST that a person sends by pressing a
 * button (sending a chat message), and every response says what that press
 * cost, because the person paying is the one who should be able to see it.
 * There is deliberately no route that starts AI work from a GET, a page load
 * or a background job.
 */

export const aiFeatures = [
  "assistant_chat",
  /*
   * Retired as buttons when the single chat replaced them, but still the names
   * on spend already in `ai_usage_events`, which the Costs page reads back.
   */
  "stock_capture_identify",
  "delivery_note_scan",
  "job_parts_list",
  "reorder_summary",
  "ask_stock",
  "item_suggest",
  "duplicate_finder",
  "invoice_read",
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

export const MAX_AI_IMAGES = 3;
export const MAX_AI_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_AI_TEXT_CHARACTERS = 2_000;

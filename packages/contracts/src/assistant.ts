import type { AiCostView, AiImageInput } from "./ai";

/**
 * The chat assistant. One conversation surface that can look things up in
 * StockControl and propose changes to it. It can only *propose* a change: a
 * write becomes an action the person must confirm in the chat, and the server
 * keeps the exact arguments, so what was shown is what runs.
 */

export const MAX_ASSISTANT_MESSAGE_CHARACTERS = 4_000;
export const ASSISTANT_RETENTION_DAYS = 90;

export interface AssistantItemLink {
  readonly id: string;
  readonly reference: string;
  readonly name: string;
  readonly unit: string;
  readonly onHand: string;
}

export interface AssistantPhotoSuggestion {
  readonly name?: string;
  readonly partNumber?: string;
}

/** What the assistant did while answering, shown under its reply. */
export interface AssistantStepView {
  /** Stable within one reply, so a streamed step can be updated when it finishes. */
  readonly id: string;
  /** Plain English, such as “Looked up stock for 22 mm elbow”. */
  readonly label: string;
  readonly status: "running" | "done" | "failed" | "awaiting_confirmation";
  /** A short plain-English result, such as “3 items found”. */
  readonly detail: string | null;
  readonly items?: readonly AssistantItemLink[];
  readonly photoSuggestion?: AssistantPhotoSuggestion;
}

export const assistantActionStatuses = [
  "Pending",
  "Confirmed",
  "Cancelled",
  "Expired",
  "Failed",
] as const;
export type AssistantActionStatus = (typeof assistantActionStatuses)[number];

/** A change the assistant proposed, waiting for a person to press Confirm. */
export interface AssistantActionView {
  readonly id: string;
  /** What will happen, in plain English and with real names, not ids. */
  readonly summary: string;
  /** Extra lines under the summary, such as the stock level before and after. */
  readonly details: readonly string[];
  readonly status: AssistantActionStatus;
  /** What happened, once decided. Null while pending. */
  readonly outcome: string | null;
  readonly expiresAt: string;
}

export interface AssistantMessageView {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly steps: readonly AssistantStepView[];
  readonly actions: readonly AssistantActionView[];
  /** How many photos were sent with it. The photos themselves are never kept. */
  readonly imageCount: number;
  /** Present on an assistant reply: what writing it cost. */
  readonly cost: AiCostView | null;
  readonly createdAt: string;
}

export interface AssistantConversationSummary {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: string;
}

export interface AssistantConversationView extends AssistantConversationSummary {
  readonly messages: readonly AssistantMessageView[];
}

export interface AssistantConversationListResponse {
  readonly conversations: readonly AssistantConversationSummary[];
}

export interface AssistantSendRequest {
  /** Omit to start a new conversation. */
  readonly conversationId?: string;
  readonly text: string;
  readonly images?: readonly AiImageInput[];
}

/**
 * What the send route streams back, one JSON object per server-sent event.
 * `text` pieces are for showing while the answer is written; the `done`
 * message is the stored truth and replaces whatever was assembled from them.
 */
export type AssistantStreamEvent =
  | { readonly type: "conversation"; readonly conversation: AssistantConversationSummary }
  | { readonly type: "text"; readonly delta: string }
  | { readonly type: "step"; readonly step: AssistantStepView }
  | { readonly type: "action"; readonly action: AssistantActionView }
  | { readonly type: "done"; readonly message: AssistantMessageView }
  | { readonly type: "error"; readonly code: string; readonly message: string };

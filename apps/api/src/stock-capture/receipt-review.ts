import {
  resourceUnavailable,
  type RecognitionCandidateView,
  type RecognitionSessionView,
  type ReceiptReviewSuggestion,
  type ReceiptReviewSuggestionInput,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely, Transaction } from "kysely";

import { presentRecognitionSession } from "./recognition-presenter";

const SCHEMA = "stockcontrol";

interface ReceiptReviewPage {
  readonly reviews: readonly {
    readonly sessionId: string;
    readonly createdAt: string;
    readonly detectedBarcodes: readonly string[];
    readonly recognisedIdentity: RecognitionSessionView["suggestedDraft"];
    readonly candidates: readonly (Pick<
      RecognitionCandidateView,
      "kind" | "confidence" | "identity"
    > & {
      readonly candidateId: string;
      readonly itemReference: string | null;
    })[];
    readonly observations: readonly string[];
    readonly savedSuggestion: ReceiptReviewSuggestion | null;
  }[];
  readonly limit: number;
  readonly offset: number;
  readonly hasMore: boolean;
}

export async function listReceiptReviews(
  database: Kysely<StockControlDatabase>,
  actorId: string,
  limit: number,
  offset: number,
): Promise<ReceiptReviewPage> {
  const sessions = await database
    .withSchema(SCHEMA)
    .selectFrom("stock_recognition_sessions as session")
    .innerJoin("stock_capture_batches as batch", "batch.id", "session.batch_id")
    .select("session.id")
    .where("session.actor_user_id", "=", actorId)
    .where("batch.actor_user_id", "=", actorId)
    .where("batch.status", "=", "Open")
    .where("session.status", "=", "ReviewReady")
    .where("session.expires_at", ">", new Date())
    .orderBy("session.created_at", "desc")
    .orderBy("session.id")
    .limit(limit + 1)
    .offset(offset)
    .execute();

  const reviews = await Promise.all(
    sessions.slice(0, limit).map(async ({ id }) => {
      const session = await presentRecognitionSession(database, id, {
        viewerUserId: actorId,
        scopeActivityToViewer: true,
      });
      return {
        sessionId: id,
        createdAt: session.createdAt,
        detectedBarcodes: session.detectedBarcodes.slice(0, 4).map(({ value }) => value),
        recognisedIdentity: session.suggestedDraft,
        candidates: session.candidates
          .filter(({ selectable }) => selectable)
          .slice(0, 3)
          .map(({ id: candidateId, kind, confidence, item, identity }) => ({
            candidateId,
            kind,
            confidence,
            identity,
            itemReference: item?.reference ?? null,
          })),
        observations: session.stageReports
          .filter(({ stage }) => stage === "Ocr" || stage === "Vlm")
          .flatMap(({ observations }) => observations)
          .slice(0, 3)
          .map((text) => text.slice(0, 200)),
        savedSuggestion: session.reviewSuggestion ?? null,
      };
    }),
  );
  return { reviews, limit, offset, hasMore: sessions.length > limit };
}

/** Save suggestions in the caller's audited transaction. Neither stock nor catalogue is written. */
export async function saveReceiptReviewSuggestions(
  tx: Transaction<StockControlDatabase>,
  actorId: string,
  drafts: readonly ReceiptReviewSuggestionInput[],
): Promise<{ readonly sessionIds: readonly string[] }> {
  const now = new Date();
  // Acquire locks in the same order for overlapping tool calls.
  for (const { sessionId, suggestion } of [...drafts].sort((a, b) =>
    a.sessionId.localeCompare(b.sessionId),
  )) {
    const session = await tx
      .withSchema(SCHEMA)
      .selectFrom("stock_recognition_sessions as session")
      .innerJoin("stock_capture_batches as batch", "batch.id", "session.batch_id")
      .select("session.id")
      .where("session.id", "=", sessionId)
      .where("session.actor_user_id", "=", actorId)
      .where("batch.actor_user_id", "=", actorId)
      .where("batch.status", "=", "Open")
      .where("session.status", "=", "ReviewReady")
      .where("session.expires_at", ">", now)
      .forUpdate("session")
      .executeTakeFirst();

    if (session === undefined) {
      throw new ApplicationFailureException(
        resourceUnavailable({
          detail:
            "A receipt is no longer ready for review in your queue. Refresh the queue and try again.",
        }),
      );
    }

    if ("candidateId" in suggestion) {
      const candidate = await tx
        .withSchema(SCHEMA)
        .selectFrom("stock_recognition_candidates")
        .select("id")
        .where("id", "=", suggestion.candidateId)
        .where("session_id", "=", sessionId)
        .executeTakeFirst();
      if (candidate === undefined) {
        throw new ApplicationFailureException(
          resourceUnavailable({
            detail: "The suggested match is no longer available for this receipt.",
          }),
        );
      }
    }

    await tx
      .withSchema(SCHEMA)
      .updateTable("stock_recognition_sessions")
      .set({ review_suggestion: JSON.stringify(suggestion) })
      .where("id", "=", sessionId)
      .execute();
  }

  return { sessionIds: drafts.map(({ sessionId }) => sessionId) };
}

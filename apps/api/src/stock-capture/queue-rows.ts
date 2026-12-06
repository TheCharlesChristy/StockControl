import type {
  ConfidenceBand,
  QueueBestGuess,
  RecognitionIdentityDraft,
  RecognitionQueueRowView,
  RecognitionSessionStatus,
  StockCaptureQueueSummary,
} from "@stockcontrol/contracts";
import type { STOCKCONTROL_SCHEMA, StockControlDatabase } from "@stockcontrol/platform-database";
import type { Kysely } from "kysely";

import {
  identityDraftFrom,
  stageReportsFromManifest,
  suggestedDraftFromManifest,
} from "./recognition-presenter";

const SCHEMA: typeof STOCKCONTROL_SCHEMA = "stockcontrol";

/*
 * Statuses whose photographs are already gone. Looking for a thumbnail on them
 * is a query that can only come back empty.
 */
const PHOTOS_GONE: ReadonlySet<RecognitionSessionStatus> = new Set([
  "Committed",
  "Cancelled",
  "Expired",
]);

const WORKING: readonly RecognitionSessionStatus[] = [
  "AwaitingUpload",
  "Queued",
  "ProcessingBarcode",
  "ProcessingImages",
  "Enriching",
  "Fusing",
];

export interface QueueSessionInput {
  readonly id: string;
  readonly status: RecognitionSessionStatus;
  readonly model_manifest: unknown;
}

type QueueExtras = Pick<RecognitionQueueRowView, "thumbnailUrl" | "bestGuess" | "problem">;

/**
 * The manufacturer is put in front of the name only when the name does not
 * already say it, because a model that was told to use both often does and
 * "Pegler Pegler 22 mm elbow" reads as a fault.
 */
export const draftDisplayName = (draft: RecognitionIdentityDraft): string => {
  const manufacturer = draft.manufacturer?.trim() ?? "";
  const name = draft.name.trim();
  if (manufacturer === "") return name;
  if (name === "") return manufacturer;
  return name.toLocaleLowerCase().includes(manufacturer.toLocaleLowerCase())
    ? name
    : `${manufacturer} ${name}`;
};

/**
 * Why the recogniser had nothing to offer, when it said so. Only the reading
 * stage's own plain-English note is used: it is the one sentence a person can
 * act on ("the monthly limit was reached", "AI has not been set up"), and
 * inventing a second wording here would let the two drift apart.
 */
export const problemFromManifest = (manifest: unknown): string | null => {
  const report = stageReportsFromManifest(manifest).find(
    (entry) => entry.stage === "Vlm" && entry.outcome !== "Succeeded",
  );
  return report?.observations[0] ?? null;
};

interface TopCandidate {
  readonly kind: "InternalItem" | "ExternalDraft";
  readonly itemName: string | null;
  readonly identity: unknown;
  readonly confidence: ConfidenceBand;
}

export const bestGuessFor = (
  candidate: TopCandidate | undefined,
  manifest: unknown,
): QueueBestGuess | null => {
  if (candidate !== undefined) {
    const name =
      candidate.kind === "InternalItem" && candidate.itemName !== null
        ? candidate.itemName
        : draftDisplayName(identityDraftFrom(candidate.identity));
    if (name !== "") {
      return {
        name,
        confidence: candidate.confidence,
        inCatalogue: candidate.kind === "InternalItem",
      };
    }
  }

  const draft = suggestedDraftFromManifest(manifest);
  const name = draft === null ? "" : draftDisplayName(draft);
  return name === "" ? null : { name, confidence: null, inCatalogue: false };
};

/**
 * Three queries for the whole queue, however long it is, rather than three
 * per row: the page refreshes itself every few seconds while it is open.
 */
export const loadQueueExtras = async (
  database: Kysely<StockControlDatabase>,
  sessions: readonly QueueSessionInput[],
): Promise<ReadonlyMap<string, QueueExtras>> => {
  const withPhotos = sessions.filter((session) => !PHOTOS_GONE.has(session.status));
  const ready = sessions.filter((session) => session.status === "ReviewReady");

  const [images, candidates] = await Promise.all([
    withPhotos.length === 0
      ? []
      : database
          .withSchema(SCHEMA)
          .selectFrom("stock_recognition_images")
          .select(["session_id", "id", "ordinal"])
          .where(
            "session_id",
            "in",
            withPhotos.map((session) => session.id),
          )
          .where("deleted_at", "is", null)
          .orderBy("ordinal")
          .execute(),
    ready.length === 0
      ? []
      : database
          .withSchema(SCHEMA)
          .selectFrom("stock_recognition_candidates")
          .leftJoin("items", "items.id", "stock_recognition_candidates.item_id")
          .select([
            "stock_recognition_candidates.session_id as session_id",
            "stock_recognition_candidates.kind as kind",
            "stock_recognition_candidates.identity as identity",
            "stock_recognition_candidates.confidence_band as confidence",
            "items.name as item_name",
          ])
          .where(
            "stock_recognition_candidates.session_id",
            "in",
            ready.map((session) => session.id),
          )
          .orderBy("stock_recognition_candidates.rank")
          .execute(),
  ]);

  const firstImage = new Map<string, string>();
  for (const image of images) {
    if (!firstImage.has(image.session_id)) firstImage.set(image.session_id, image.id);
  }
  const topCandidate = new Map<string, TopCandidate>();
  for (const candidate of candidates) {
    if (!topCandidate.has(candidate.session_id)) {
      topCandidate.set(candidate.session_id, {
        kind: candidate.kind,
        itemName: candidate.item_name,
        identity: candidate.identity,
        confidence: candidate.confidence,
      });
    }
  }

  return new Map(
    sessions.map((session) => {
      const imageId = firstImage.get(session.id);
      const bestGuess =
        session.status === "ReviewReady"
          ? bestGuessFor(topCandidate.get(session.id), session.model_manifest)
          : null;
      return [
        session.id,
        {
          thumbnailUrl:
            imageId === undefined
              ? null
              : `/api/v1/stock-capture/sessions/${session.id}/images/${imageId}`,
          bestGuess,
          problem:
            session.status === "ReviewReady" && bestGuess === null
              ? problemFromManifest(session.model_manifest)
              : null,
        },
      ] as const;
    }),
  );
};

/**
 * How much of a person's queue wants what. Counts only: the sidebar and the
 * Assistant both read this, and neither needs a name, a photograph or an id.
 * Stuck means failed, because an expired item is something that happened to
 * the photographs rather than something waiting to be dealt with.
 */
export const countQueue = async (
  database: Kysely<StockControlDatabase>,
  actorUserId: string,
): Promise<StockCaptureQueueSummary> => {
  const rows = await database
    .withSchema(SCHEMA)
    .selectFrom("stock_recognition_sessions")
    .innerJoin(
      "stock_capture_batches",
      "stock_capture_batches.id",
      "stock_recognition_sessions.batch_id",
    )
    .select(["stock_recognition_sessions.status as status"])
    .select((eb) => eb.fn.countAll<string>().as("total"))
    .where("stock_capture_batches.actor_user_id", "=", actorUserId)
    .where("stock_capture_batches.status", "=", "Open")
    .where("stock_recognition_sessions.status", "in", ["ReviewReady", "Failed", ...WORKING])
    .groupBy("stock_recognition_sessions.status")
    .execute();

  let ready = 0;
  let working = 0;
  let stuck = 0;
  for (const row of rows) {
    const total = Number(row.total);
    if (row.status === "ReviewReady") ready += total;
    else if (row.status === "Failed") stuck += total;
    else working += total;
  }
  return { ready, working, stuck };
};

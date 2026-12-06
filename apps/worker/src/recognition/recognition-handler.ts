import { createHash, randomUUID } from "node:crypto";

import type { Kysely, Transaction } from "kysely";

import type {
  BackgroundJobEnvelope,
  LocalBarcodeObservation,
  RecognitionIdentityDraft,
  RecognitionSessionStatus,
  RecognitionStageReportView,
} from "@stockcontrol/contracts";
import type { StructuredLogger } from "@stockcontrol/platform";
import { AiError, type AiClient } from "@stockcontrol/platform-ai";
import {
  canonicalGtin,
  validateProductCode,
  type CandidateIdentityInput,
  type FusedCandidate,
  type StageResult,
} from "@stockcontrol/module-stock-capture";
import type { STOCKCONTROL_SCHEMA, StockControlDatabase } from "@stockcontrol/platform-database";

import {
  AiReadingInvalidError,
  MAX_CATALOGUE_OFFERED,
  readPhotos,
  type AiReading,
  type VlmProposal,
} from "./ai-reader";
import {
  barcodeStageResult,
  catalogueStageResult,
  categoryStageResult,
  runFusion,
  vlmStageResult,
  webStageResult,
} from "./candidate-fusion";
import { loadRecentCatalogue, queryCatalogue, type CatalogueMatch } from "./catalogue-retrieval";
import type { ImageStorage } from "./image-storage";
import type { VisualShadow } from "./visual-shadow";
import type { RecognitionPipelineConfiguration } from "./recognition-configuration";
import { gatherWebEvidence } from "./web-evidence";

/*
 * The "Recognize" job handler, specification sections 7 and 9.3. It owns:
 * downloading and re-verifying Bucket objects, invoking model services with
 * deadlines, catalogue retrieval, in-memory visual search, bounded web
 * evidence, deterministic fusion, and the transactional candidate/session
 * write that ends the job.
 *
 * Every model-backed stage degrades to `Unavailable` on its own rather than
 * failing the job — a session reaches `ReviewReady` on whatever evidence
 * exists, even if that is none at all, because "type it in" is always the
 * fallback a person has. `Failed` is reserved for the one case where there
 * is nothing to review at all: no verified photograph and no local code.
 */

const SCHEMA: typeof STOCKCONTROL_SCHEMA = "stockcontrol";

type Database = Kysely<StockControlDatabase> | Transaction<StockControlDatabase>;

interface ImageRow {
  readonly id: string;
  readonly ordinal: number;
  readonly object_key: string;
  readonly sha256: string;
}

interface VerifiedImage {
  readonly ordinal: number;
  readonly bytes: Buffer;
  readonly mediaType: string;
}

interface GatheredEvidence {
  readonly results: readonly StageResult[];
  readonly stageReports: readonly RecognitionStageReportView[];
  readonly suggestedDraft: RecognitionIdentityDraft | null;
}

export interface RecognitionHandlerDependencies {
  readonly database: Kysely<StockControlDatabase>;
  readonly imageStorage: ImageStorage;
  readonly configuration: RecognitionPipelineConfiguration;
  /** Undefined when no AI provider is configured; the stages that need one report Unavailable. */
  readonly ai: AiClient | undefined;
  readonly logger: StructuredLogger;
  /** The own-photo match, run unseen. Undefined switches it off. */
  readonly visualShadow?: VisualShadow | undefined;
}

/**
 * Every non-terminal session status the worker still owns. A lease can be
 * lost and reclaimed mid-job (ADR 0004), so a retried run may resume from
 * any of these, not only the one it left off at — the guard below only has
 * to prove nobody has cancelled, expired, or completed the session out from
 * under it, not that this is exactly the step it expected next.
 */
const PROCESSING_STATUSES: readonly RecognitionSessionStatus[] = [
  "Queued",
  "ProcessingBarcode",
  "ProcessingImages",
  "Enriching",
  "Fusing",
];

/** True when the guarded write actually happened — false means a concurrent
 * cancellation, expiry, or duplicate run already moved the session on, and
 * this handler must stop touching it. */
const advanceStatus = async (
  database: Database,
  sessionId: string,
  to: RecognitionSessionStatus,
): Promise<boolean> => {
  const result = await database
    .withSchema(SCHEMA)
    .updateTable("stock_recognition_sessions")
    .set({ status: to, updated_at: new Date() })
    .where("id", "=", sessionId)
    .where("status", "in", PROCESSING_STATUSES)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
};

const readLocalCodeValues = (localCodes: unknown): readonly LocalBarcodeObservation[] => {
  if (!Array.isArray(localCodes)) return [];
  const codes: LocalBarcodeObservation[] = [];
  for (const entry of localCodes) {
    if (typeof entry !== "object" || entry === null) continue;
    const { value, symbology, imageOrdinal, readerVersion } = entry as Record<string, unknown>;
    if (typeof value !== "string" || typeof symbology !== "string") continue;
    const safeImageOrdinal =
      typeof imageOrdinal === "number" &&
      Number.isInteger(imageOrdinal) &&
      imageOrdinal >= 1 &&
      imageOrdinal <= 5
        ? imageOrdinal
        : 1;
    codes.push({
      value,
      symbology,
      imageOrdinal: safeImageOrdinal,
      readerVersion: typeof readerVersion === "string" ? readerVersion : "unknown",
    });
  }
  return codes;
};

/** Downloads each declared image and keeps only the ones whose bytes match
 * the digest declared at upload time (spec: "the worker re-checks ... digest
 * ... on what actually arrived"). A mismatch is marked Rejected, not
 * retried — the browser already had its one chance to upload the right
 * bytes, and a second attempt would just be trusting the same channel twice. */
const verifyImages = async (
  database: Database,
  imageStorage: ImageStorage,
  images: readonly ImageRow[],
  logger: StructuredLogger,
): Promise<readonly VerifiedImage[]> => {
  const verified: VerifiedImage[] = [];

  for (const image of images) {
    try {
      const downloaded = await imageStorage.getObject(image.object_key);
      const digest = createHash("sha256").update(downloaded.bytes).digest("hex");
      const status = digest === image.sha256 ? "Verified" : "Rejected";

      await database
        .withSchema(SCHEMA)
        .updateTable("stock_recognition_images")
        .set({ status })
        .where("id", "=", image.id)
        .execute();

      if (status === "Verified") {
        verified.push({
          ordinal: image.ordinal,
          bytes: downloaded.bytes,
          mediaType: downloaded.mediaType,
        });
      }
    } catch (error: unknown) {
      logger.error({
        event: "recognition.image_download_failed",
        imageId: image.id,
        errorName: error instanceof Error ? error.name : "Unknown",
      });
      await database
        .withSchema(SCHEMA)
        .updateTable("stock_recognition_images")
        .set({ status: "Rejected" })
        .where("id", "=", image.id)
        .execute();
    }
  }

  return verified;
};

export interface AggregatedIdentifiers {
  readonly barcodeLikeCandidates: readonly string[];
  readonly partNumberCandidates: readonly string[];
  readonly nameFragments: readonly string[];
  readonly manufacturerTokens: readonly string[];
  readonly validatedGtin: string | null;
}

export const aggregateIdentifiers = (
  reading: AiReading | null,
  localCodes: readonly LocalBarcodeObservation[],
): AggregatedIdentifiers => {
  const barcodeLike = new Set<string>();
  const partNumbers = new Set<string>();
  const names = new Set<string>();
  const manufacturers = new Set<string>();
  let validatedGtin: string | null = null;

  const considerCode = (value: string, symbology: string): void => {
    const validated = validateProductCode({ value, symbology });
    if (validated === null) return;
    // A validated code is exactly what the catalogue's barcode/reference
    // lookup searches on, which is what makes a local scan reach queryCatalogue.
    barcodeLike.add(validated.value);
    if (validated.canonicalGtin !== null) {
      barcodeLike.add(validated.canonicalGtin);
      validatedGtin ??= validated.canonicalGtin;
    }
  };

  // A code the model read off the packaging has no symbology and may be
  // misread, so it only counts when it checks out as a real GTIN; anything else
  // it saw is kept as an unvalidated lookup string, and a wrong one just finds
  // nothing.
  const considerReadCode = (value: string): void => {
    const gtin = canonicalGtin(value);
    if (gtin !== null) {
      barcodeLike.add(gtin);
      validatedGtin ??= gtin;
    } else if (value.trim().length >= 4) {
      barcodeLike.add(value.trim());
    }
  };

  for (const code of localCodes) considerCode(code.value, code.symbology);

  for (const photo of reading?.photos ?? []) {
    for (const value of photo.codes) considerReadCode(value);
  }

  const proposal = reading?.proposal;
  if (proposal?.kind === "ExternalIdentity") {
    if (proposal.barcode !== null) considerReadCode(proposal.barcode);
    if (proposal.partNumber !== null) partNumbers.add(proposal.partNumber);
    if (proposal.name !== "") names.add(proposal.name);
    if (proposal.manufacturer !== null) manufacturers.add(proposal.manufacturer);
  }

  return {
    barcodeLikeCandidates: [...barcodeLike],
    partNumberCandidates: [...partNumbers],
    nameFragments: [...names],
    manufacturerTokens: [...manufacturers],
    validatedGtin,
  };
};

const draftHasEvidence = (draft: RecognitionIdentityDraft): boolean =>
  draft.name.trim() !== "" ||
  draft.manufacturer !== null ||
  draft.partNumber !== null ||
  draft.barcode !== null ||
  draft.variantAttributes.length > 0;

/**
 * Keeps useful structured evidence even when deterministic fusion cannot
 * produce a catalogue candidate. The person still confirms every field; this
 * only prevents work that already succeeded from disappearing behind a blank
 * manual-entry form.
 */
export const suggestedDraftFromEvidence = (
  identifiers: AggregatedIdentifiers,
  proposal: VlmProposal | null,
  localCodes: readonly LocalBarcodeObservation[],
): RecognitionIdentityDraft | null => {
  const external = proposal?.kind === "ExternalIdentity" ? proposal : null;
  const draft: RecognitionIdentityDraft = {
    manufacturer: external?.manufacturer ?? identifiers.manufacturerTokens[0] ?? null,
    name: (external?.name ?? identifiers.nameFragments[0] ?? "").slice(0, 120),
    partNumber: identifiers.partNumberCandidates[0] ?? null,
    barcode:
      identifiers.validatedGtin ??
      identifiers.barcodeLikeCandidates[0] ??
      localCodes[0]?.value ??
      null,
    unit: null,
    variantAttributes: external?.variantAttributes.slice(0, 8) ?? [],
  };

  return draftHasEvidence(draft) ? draft : null;
};

const catalogueMatchIdentity = (match: CatalogueMatch): CandidateIdentityInput => ({
  itemId: match.itemId,
  barcode: match.barcode,
  partNumber: match.partNumber,
  name: match.name,
});

/*
 * This sentence is what a stockroom sees on the line, so it says what the
 * provider said (its status and its own short error identifiers, which the AI
 * client has already restricted to plain identifiers) and who can fix it.
 * "Refused the request" alone sent a person to retry something that only an
 * administrator could mend, and hid an expired key behind a shrug.
 */
const providerDetail = (error: AiError): string =>
  error.status === undefined
    ? ""
    : ` (error ${String(error.status)}${
        error.providerReason === undefined ? "" : `: ${error.providerReason}`
      })`;

const failureNote = (error: unknown): string => {
  if (error instanceof AiError) {
    const detail = providerDetail(error);
    const reason = error.providerReason ?? "";
    switch (error.code) {
      case "ai.budget_exhausted":
        return "This month's AI spending limit has been reached.";
      case "ai.timed_out":
        return "The AI provider took too long to answer. Try again.";
      case "ai.rate_limited":
        return reason.includes("insufficient_quota")
          ? `The AI account has run out of credit${detail}. An administrator needs to add credit, then press Try again.`
          : `The AI provider is busy${detail}. Try again in a minute.`;
      case "ai.provider_rejected":
        if (error.status === 401 || error.status === 403) {
          return reason.includes("expired")
            ? `The AI provider says the API key has expired${detail}. An administrator needs to replace the key, then press Try again.`
            : `The AI provider did not accept the API key${detail}. An administrator needs to check it, then press Try again.`;
        }
        if (error.status === 404) {
          return `The AI provider does not know the model name${detail}. An administrator needs to check it.`;
        }
        return `The AI provider refused the request${detail}. An administrator needs to check the API key and model name.`;
      case "ai.unreachable":
        return "The AI provider could not be reached. Check the connection and try again.";
      default:
        return "The AI provider could not complete the request. Try again.";
    }
  }
  return error instanceof AiReadingInvalidError
    ? "The AI gave an answer that could not be used. Try again."
    : "The AI provider could not complete the request. Try again.";
};

/**
 * Runs every evidence stage this handler owns and returns the flat evidence
 * list `runFusion` expects. A stage that cannot run reports itself
 * Unavailable rather than failing the job, so a barcode scan and a catalogue
 * lookup still reach the review screen when the AI provider is down, unset or
 * over its limit.
 */
const gatherEvidence = async (
  database: Database,
  sessionId: string,
  ai: AiClient | undefined,
  configuration: RecognitionPipelineConfiguration,
  verifiedImages: readonly VerifiedImage[],
  localCodes: readonly LocalBarcodeObservation[],
  actorUserId: string,
  logger: StructuredLogger,
  visualShadow: VisualShadow | undefined,
): Promise<GatheredEvidence | null> => {
  const results: StageResult[] = [];
  const stageReports: RecognitionStageReportView[] = [];
  let reading: AiReading | null = null;
  let recent: Awaited<ReturnType<typeof loadRecentCatalogue>> = [];

  /*
   * Started before the AI call so a sleeping recognition-core wakes while the
   * provider is thinking instead of after it. It cannot reject, so leaving it
   * unawaited on an early return is safe.
   */
  const shadow =
    visualShadow === undefined || verifiedImages.length === 0
      ? Promise.resolve<readonly RecognitionStageReportView[]>([])
      : visualShadow(sessionId, verifiedImages);

  if (verifiedImages.length > 0) {
    if (ai === undefined) {
      stageReports.push({
        stage: "Vlm",
        outcome: "Unavailable",
        imageOrdinal: null,
        observations: [
          "AI has not been set up, so the photographs were not read. An administrator can add a provider in the settings.",
        ],
      });
    } else {
      try {
        recent = await loadRecentCatalogue(database, MAX_CATALOGUE_OFFERED);
        reading = await readPhotos(ai, {
          images: verifiedImages.map((image) => ({
            ordinal: image.ordinal,
            base64: image.bytes.toString("base64"),
            mediaType: image.mediaType,
          })),
          catalogue: recent,
          localCodes: localCodes.map((code) => code.value),
          actorUserId,
        });
      } catch (error: unknown) {
        // The error's name, never its message: a driver or HTTP error can carry
        // a URL with credentials in it.
        logger.error({
          event: "recognition.ai_unavailable",
          errorName: error instanceof Error ? error.name : "Unknown",
          code: error instanceof AiError ? error.code : null,
        });
        stageReports.push({
          stage: "Vlm",
          outcome: "Unavailable",
          imageOrdinal: null,
          observations: [failureNote(error)],
        });
      }
    }
  }

  // Reported only; nothing below reads it, which is what keeps it a shadow.
  stageReports.push(...(await shadow));

  if (reading !== null) {
    await database
      .withSchema(SCHEMA)
      .updateTable("stock_recognition_sessions")
      .set({ local_codes: JSON.stringify(localCodes) })
      .where("id", "=", sessionId)
      .execute();
    for (const photo of reading.photos) {
      stageReports.push(
        {
          stage: "Ocr",
          outcome: "Succeeded",
          imageOrdinal: photo.imageOrdinal,
          observations: photo.textLines,
        },
        {
          stage: "Category",
          outcome: photo.category === null ? "NotApplicable" : "Succeeded",
          imageOrdinal: photo.imageOrdinal,
          observations: photo.category === null ? [] : [photo.category],
        },
      );
    }
  }

  if (localCodes.length > 0) {
    for (const code of localCodes) {
      stageReports.push({
        stage: "Barcode",
        outcome: "Succeeded",
        imageOrdinal: code.imageOrdinal,
        observations: [`${code.symbology}: ${code.value}`],
      });
    }
  }

  // The photographs have now been read. Do not claim enrichment has started
  // until that remote call has actually finished.
  if (!(await advanceStatus(database, sessionId, "Enriching"))) return null;

  const identifiers = aggregateIdentifiers(reading, localCodes);
  const suggestedDraft = suggestedDraftFromEvidence(
    identifiers,
    reading?.proposal ?? null,
    localCodes,
  );

  const catalogueMatches = await queryCatalogue(database, {
    barcodeLikeCandidates: identifiers.barcodeLikeCandidates,
    partNumberCandidates: identifiers.partNumberCandidates,
    nameFragments: identifiers.nameFragments,
  }).catch((): readonly CatalogueMatch[] => []);

  catalogueMatches.forEach((match, index) => {
    const imageOrdinal = reading?.photos[0]?.imageOrdinal ?? localCodes[0]?.imageOrdinal ?? 1;
    if (match.matchedBy === "Barcode") {
      results.push(barcodeStageResult(match, imageOrdinal, index + 1));
    } else {
      results.push(catalogueStageResult(match, imageOrdinal, index + 1));
    }
  });

  for (const photo of reading?.photos ?? []) {
    if (photo.category !== null)
      results.push(categoryStageResult(photo.category, photo.imageOrdinal, 1));
  }

  const webOutcome = await gatherWebEvidence(
    {
      validatedGtin: identifiers.validatedGtin,
      manufacturerTokens: identifiers.manufacturerTokens,
      partNumberCandidates: identifiers.partNumberCandidates,
      nameFragments: identifiers.nameFragments,
    },
    {
      braveApiKey: configuration.braveSearchApiKey,
      fetchTimeoutMilliseconds: configuration.webFetchTimeoutMilliseconds,
    },
  ).catch(() => null);
  webOutcome?.results.forEach((result, index) => {
    results.push(webStageResult(result, index + 1));
  });

  if (!(await advanceStatus(database, sessionId, "Fusing"))) return null;

  if (reading !== null) {
    // Items the model could name, plus whatever the lookup found, so a model
    // that recognised a stocked item and a lookup that found it agree.
    const identityById = new Map<string, CandidateIdentityInput>([
      ...recent.map((entry): [string, CandidateIdentityInput] => [
        entry.itemId,
        {
          itemId: entry.itemId,
          barcode: entry.barcode,
          partNumber: entry.partNumber,
          name: entry.name,
        },
      ]),
      ...catalogueMatches.map((match): [string, CandidateIdentityInput] => [
        match.itemId,
        catalogueMatchIdentity(match),
      ]),
    ]);
    const stageResult = vlmStageResult(
      reading.proposal,
      identityById,
      reading.proposal.kind === "Unknown"
        ? null
        : (reading.proposal.evidenceImageOrdinals[0] ?? reading.photos[0]?.imageOrdinal ?? null),
    );
    if (stageResult !== null) results.push(stageResult);
    stageReports.push({
      stage: "Vlm",
      outcome: "Succeeded",
      imageOrdinal: null,
      observations:
        reading.proposal.kind === "Unknown"
          ? ["Photo analysis completed but did not identify the item."]
          : ["Photo analysis proposed an identity."],
    });
  }

  return { results, stageReports, suggestedDraft };
};

const candidateKind = (candidate: FusedCandidate): "InternalItem" | "ExternalDraft" =>
  candidate.identity.itemId !== null && candidate.identity.itemId !== undefined
    ? "InternalItem"
    : "ExternalDraft";

const writeResults = async (
  database: Kysely<StockControlDatabase>,
  sessionId: string,
  candidates: readonly FusedCandidate[],
  modelManifest: Record<string, unknown>,
): Promise<boolean> =>
  database.transaction().execute(async (tx) => {
    const moved = await advanceStatus(tx, sessionId, "ReviewReady");
    if (!moved) return false;

    if (candidates.length > 0) {
      await tx
        .withSchema(SCHEMA)
        .insertInto("stock_recognition_candidates")
        .values(
          candidates.map((candidate, index) => ({
            id: randomUUID(),
            session_id: sessionId,
            rank: index + 1,
            kind: candidateKind(candidate),
            item_id: candidate.identity.itemId ?? null,
            identity: JSON.stringify(candidate.identity),
            confidence_band: candidate.confidence,
            fusion_score: candidate.score,
            evidence: JSON.stringify(candidate.evidence),
            model_manifest: JSON.stringify(modelManifest),
          })),
        )
        .onConflict((conflict) => conflict.columns(["session_id", "rank"]).doNothing())
        .execute();
    }

    await tx
      .withSchema(SCHEMA)
      .updateTable("stock_recognition_sessions")
      .set({ model_manifest: JSON.stringify(modelManifest) })
      .where("id", "=", sessionId)
      .execute();

    return true;
  });

const markFailed = async (
  database: Kysely<StockControlDatabase>,
  sessionId: string,
  failureCode: string,
): Promise<void> => {
  await database
    .withSchema(SCHEMA)
    .updateTable("stock_recognition_sessions")
    .set({ status: "Failed", failure_code: failureCode, updated_at: new Date() })
    .where("id", "=", sessionId)
    .where("status", "in", PROCESSING_STATUSES)
    .execute();
};

export const createRecognitionHandler = (
  dependencies: RecognitionHandlerDependencies,
): ((job: BackgroundJobEnvelope<{ readonly sessionId: string }>) => Promise<void>) => {
  const { database, imageStorage, configuration, ai, logger, visualShadow } = dependencies;

  return async (job) => {
    const { sessionId } = job.payload;

    const session = await database
      .withSchema(SCHEMA)
      .selectFrom("stock_recognition_sessions")
      .select(["id", "status", "local_codes", "actor_user_id"])
      .where("id", "=", sessionId)
      .executeTakeFirst();

    if (session === undefined) {
      logger.log({ event: "recognition.session_missing", sessionId });
      return;
    }
    // A retried job (lease lost and reclaimed mid-run — ADR 0004) can find
    // the session anywhere in PROCESSING_STATUSES, not only "Queued": it
    // resumes from here rather than refusing to touch a session it already
    // owns. Only a status this handler no longer owns — reviewable,
    // committed, cancelled, expired — is a reason to stop.
    if (!PROCESSING_STATUSES.includes(session.status)) {
      logger.log({
        event: "recognition.session_not_processing",
        sessionId,
        status: session.status,
      });
      return;
    }

    if (!(await advanceStatus(database, sessionId, "ProcessingBarcode"))) return;

    const imageRows = await database
      .withSchema(SCHEMA)
      .selectFrom("stock_recognition_images")
      .select(["id", "ordinal", "object_key", "sha256"])
      .where("session_id", "=", sessionId)
      .orderBy("ordinal")
      .execute();

    const verifiedImages = await verifyImages(database, imageStorage, imageRows, logger);
    const localCodes = readLocalCodeValues(session.local_codes);

    if (verifiedImages.length === 0 && localCodes.length === 0) {
      await markFailed(database, sessionId, "capture.recognition_unavailable");
      return;
    }

    if (!(await advanceStatus(database, sessionId, "ProcessingImages"))) return;

    const evidence = await gatherEvidence(
      database,
      sessionId,
      ai,
      configuration,
      verifiedImages,
      localCodes,
      session.actor_user_id,
      logger,
      visualShadow,
    );
    if (evidence === null) return;

    const outcome = runFusion(evidence.results);
    const modelManifest = {
      fusionWeights: outcome.weightsVersion,
      stageReports: evidence.stageReports,
      suggestedDraft: evidence.suggestedDraft,
    };

    const wrote = await writeResults(database, sessionId, outcome.candidates, modelManifest);
    if (!wrote) {
      logger.log({ event: "recognition.session_moved_during_fusion", sessionId });
    }
  };
};

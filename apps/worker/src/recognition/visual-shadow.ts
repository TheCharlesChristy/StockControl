import type { Kysely } from "kysely";

import type { RecognitionStageReportView } from "@stockcontrol/contracts";
import { matchVisual, type VisualMatchOutcome } from "@stockcontrol/module-stock-capture";
import type { StructuredLogger } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";

import {
  RecognitionCoreClient,
  type AnalyseSessionResult,
  type RecognitionCoreImageInput,
} from "./core-client";
import type { RecognitionPipelineConfiguration } from "./recognition-configuration";
import { waitUntilServiceReady, type ServiceWakeResult } from "./service-wake";
import { loadVisualIndex } from "./visual-index-store";

/*
 * The own-photo match, in shadow mode.
 *
 * It answers "which item already held does this photograph look like?" and
 * records the answer, but nothing reads the record to decide anything: it is
 * not fed to fusion and the review screen does not show it. The thresholds in
 * `matchVisual` were chosen without any measurements, and the cardboard-box
 * case is exactly where an uncalibrated threshold would confidently name the
 * wrong item. Running it unseen on real photographs is how real similarities
 * get measured before a person is ever asked "is it this item?".
 *
 * It must never cost a job anything: every failure, however it arises, becomes
 * an Unavailable report and a log line.
 */

export interface VisualShadowImage {
  readonly ordinal: number;
  readonly bytes: Buffer;
  readonly mediaType: string;
}

export type VisualShadow = (
  requestId: string,
  images: readonly VisualShadowImage[],
) => Promise<readonly RecognitionStageReportView[]>;

export interface VisualShadowDependencies {
  readonly database: Kysely<StockControlDatabase>;
  readonly core: {
    analyseSession(
      requestId: string,
      images: readonly RecognitionCoreImageInput[],
    ): Promise<AnalyseSessionResult>;
  };
  readonly wake: () => Promise<ServiceWakeResult>;
  readonly logger: StructuredLogger;
}

const unavailable = (note: string): readonly RecognitionStageReportView[] => [
  { stage: "VisualExample", outcome: "Unavailable", imageOrdinal: null, observations: [note] },
];

const describe = (outcome: VisualMatchOutcome): string => {
  const list = (neighbours: readonly { itemId: string; similarity: number }[]): string =>
    neighbours.map((entry) => `${entry.itemId}@${entry.similarity.toFixed(3)}`).join(" ");

  switch (outcome.kind) {
    case "Confident":
      return `Confident ${list([outcome.item])}`;
    case "Ambiguous":
      return `Ambiguous ${list(outcome.items)}`;
    case "Indeterminate":
      return `Indeterminate ${outcome.reason} ${list(outcome.nearest)}`.trim();
  }
};

export const createVisualShadow =
  ({ database, core, wake, logger }: VisualShadowDependencies): VisualShadow =>
  async (requestId, images) => {
    if (images.length === 0) return [];

    try {
      const awake = await wake();
      if (!awake.ready) return unavailable("The photo-matching service did not wake in time.");

      const analysed = await core.analyseSession(requestId, images);
      const reports: RecognitionStageReportView[] = [];
      // One index per model revision: the core reports which revision made
      // each vector, and a vector from another revision is not comparable.
      const indexes = new Map<string, Awaited<ReturnType<typeof loadVisualIndex>>>();

      for (const photo of analysed.photoResults) {
        if (photo.embedding === null) {
          reports.push({
            stage: "VisualExample",
            outcome: "Unavailable",
            imageOrdinal: photo.imageOrdinal,
            observations: ["This photograph could not be turned into a comparison."],
          });
          continue;
        }

        const { modelRevision, vector } = photo.embedding;
        let index = indexes.get(modelRevision);
        if (index === undefined) {
          index = await loadVisualIndex(database, modelRevision);
          indexes.set(modelRevision, index);
        }

        const outcome = matchVisual(vector, index);
        const observation = describe(outcome);
        logger.log({
          event: "recognition.visual_shadow",
          imageOrdinal: photo.imageOrdinal,
          modelRevision,
          examples: index.length,
          kind: outcome.kind,
          result: observation,
        });
        reports.push({
          stage: "VisualExample",
          outcome: "Succeeded",
          imageOrdinal: photo.imageOrdinal,
          observations: [observation],
        });
      }

      return reports;
    } catch (error: unknown) {
      // The error's name, never its message: it can carry a URL.
      logger.error({
        event: "recognition.visual_shadow_failed",
        errorName: error instanceof Error ? error.name : "Unknown",
      });
      return unavailable("The photo match could not be run.");
    }
  };

/** Off (undefined) unless recognition-core is configured. */
export const createVisualShadowFromConfiguration = (
  configuration: RecognitionPipelineConfiguration,
  database: Kysely<StockControlDatabase>,
  logger: StructuredLogger,
): VisualShadow | undefined => {
  const baseUrl = configuration.recognitionCoreUrl;
  if (baseUrl === undefined) return undefined;

  return createVisualShadow({
    database,
    core: new RecognitionCoreClient({
      baseUrl,
      timeoutMilliseconds: configuration.recognitionCoreTimeoutMilliseconds,
    }),
    wake: () =>
      waitUntilServiceReady(`${baseUrl}/health/live`, {
        budgetMilliseconds: configuration.recognitionServiceWakeMilliseconds,
      }),
    logger,
  });
};

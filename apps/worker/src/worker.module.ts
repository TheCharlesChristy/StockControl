import { Module, type Provider } from "@nestjs/common";
import {
  AiClient,
  createKyselyAiUsageLedger,
  loadAiConfiguration,
} from "@stockcontrol/platform-ai";
import type { Kysely } from "kysely";

import { type ReadinessChecks, type VersionInformationProvider } from "@stockcontrol/module-system";
import {
  BackgroundJobDispatcher,
  CorrelationContext,
  EnvironmentVersionProvider,
  ReadinessRegistry,
  StructuredLogger,
} from "@stockcontrol/platform";
import {
  createRuntimeDatabase,
  loadWorkerDatabaseConfiguration,
  PostgresReadinessCheck,
  type StockControlDatabase,
} from "@stockcontrol/platform-database";

import { DatabaseLifecycle } from "./database-lifecycle";
import { createCaptureCleanupHandler } from "./recognition/capture-cleanup-handler";
import { sweepCaptureLifecycle } from "./recognition/capture-expiry-sweeper";
import { S3ImageStorage, type ImageStorage } from "./recognition/image-storage";
import { createItemPhotoEnroller } from "./recognition/item-photo-enrolment";
import {
  RecognitionDispatcher,
  type RecognitionDispatcherOptions,
} from "./recognition/recognition-dispatcher";
import { resolveDispatcherOptions } from "./recognition/dispatcher-configuration";
import { loadRecognitionPipelineConfiguration } from "./recognition/recognition-configuration";
import { createRecognitionHandler } from "./recognition/recognition-handler";
import { RecognitionCoreClient } from "./recognition/core-client";
import { waitUntilServiceReady } from "./recognition/service-wake";
import { createVisualShadowFromConfiguration } from "./recognition/visual-shadow";
import { WorkerRuntime } from "./worker-runtime";
import { resolveWorkerHealthConfiguration, WorkerHealthEndpoint } from "./worker-health";
import { WORKER_TOKENS } from "./worker.tokens";

const providers: Provider[] = [
  {
    provide: WORKER_TOKENS.correlationContext,
    useFactory: () => new CorrelationContext(),
  },
  {
    provide: WORKER_TOKENS.logger,
    useFactory: (context: CorrelationContext) =>
      new StructuredLogger(context, "stockcontrol-worker"),
    inject: [WORKER_TOKENS.correlationContext],
  },
  {
    provide: WORKER_TOKENS.versionProvider,
    useFactory: () => new EnvironmentVersionProvider("stockcontrol-worker", process.env),
  },
  {
    provide: WORKER_TOKENS.database,
    useFactory: () => createRuntimeDatabase(loadWorkerDatabaseConfiguration(process.env)),
  },
  {
    provide: WORKER_TOKENS.databaseLifecycle,
    useFactory: (database: Kysely<StockControlDatabase>) => new DatabaseLifecycle(database),
    inject: [WORKER_TOKENS.database],
  },
  {
    provide: WORKER_TOKENS.readinessChecks,
    useFactory: (database: Kysely<StockControlDatabase>) => {
      const registry = new ReadinessRegistry();
      registry.register(new PostgresReadinessCheck(database));
      return registry;
    },
    inject: [WORKER_TOKENS.database],
  },
  {
    provide: WORKER_TOKENS.imageStorage,
    useFactory: (): ImageStorage => new S3ImageStorage(process.env),
  },
  {
    provide: WORKER_TOKENS.dispatcher,
    useFactory: (
      context: CorrelationContext,
      logger: StructuredLogger,
      database: Kysely<StockControlDatabase>,
      imageStorage: ImageStorage,
    ) => {
      const jobs = new BackgroundJobDispatcher(context, logger);
      const configuration = loadRecognitionPipelineConfiguration(process.env);
      /*
       * Read here so a half-set AI_API_URL / AI_API_KEY / AI_MODEL stops the
       * worker at startup, naming what is missing. With none of them set there
       * is no client and the reading stage reports itself unavailable.
       */
      const aiConfiguration = loadAiConfiguration(process.env);
      const ai =
        aiConfiguration === undefined
          ? undefined
          : new AiClient(aiConfiguration, createKyselyAiUsageLedger(database), {
              log: (entry) => {
                logger.warn(entry);
              },
            });
      jobs.register(
        "Recognize",
        createRecognitionHandler({
          database,
          imageStorage,
          configuration,
          ai,
          logger,
          visualShadow: createVisualShadowFromConfiguration(configuration, database, logger),
        }),
      );
      /*
       * Visual examples were built here from the self-hosted similarity model,
       * which has been retired. Jobs queued before that change are completed
       * without doing anything rather than left to fail and retry.
       */
      jobs.register("BuildExemplars", () => Promise.resolve());
      jobs.register(
        "DeleteObjects",
        createCaptureCleanupHandler({ database, imageStorage, logger }),
      );
      return jobs;
    },
    inject: [
      WORKER_TOKENS.correlationContext,
      WORKER_TOKENS.logger,
      WORKER_TOKENS.database,
      WORKER_TOKENS.imageStorage,
    ],
  },
  {
    provide: WORKER_TOKENS.recognitionDispatcher,
    useFactory: (
      database: Kysely<StockControlDatabase>,
      jobs: BackgroundJobDispatcher,
      logger: StructuredLogger,
    ) =>
      new RecognitionDispatcher(
        database,
        jobs,
        logger,
        resolveDispatcherOptions(process.env) satisfies RecognitionDispatcherOptions,
      ),
    inject: [WORKER_TOKENS.database, WORKER_TOKENS.dispatcher, WORKER_TOKENS.logger],
  },
  {
    provide: WORKER_TOKENS.healthEndpoint,
    useFactory: (readiness: ReadinessChecks) =>
      new WorkerHealthEndpoint(resolveWorkerHealthConfiguration(process.env), readiness),
    inject: [WORKER_TOKENS.readinessChecks],
  },
  {
    provide: WORKER_TOKENS.runtime,
    useFactory: (
      context: CorrelationContext,
      logger: StructuredLogger,
      versionProvider: VersionInformationProvider,
      healthEndpoint: WorkerHealthEndpoint,
      recognition: RecognitionDispatcher,
      database: Kysely<StockControlDatabase>,
      imageStorage: ImageStorage,
    ) => {
      const configuration = loadRecognitionPipelineConfiguration(process.env);
      const coreUrl = configuration.recognitionCoreUrl;
      // Without recognition-core there is nothing to embed with, so the
      // enrolment sweep does not exist rather than running and doing nothing.
      const enrolItemPhotos =
        coreUrl === undefined
          ? undefined
          : createItemPhotoEnroller({
              database,
              imageStorage,
              logger,
              core: new RecognitionCoreClient({
                baseUrl: coreUrl,
                timeoutMilliseconds: configuration.recognitionCoreTimeoutMilliseconds,
              }),
              wake: () =>
                waitUntilServiceReady(`${coreUrl}/health/live`, {
                  budgetMilliseconds: configuration.recognitionServiceWakeMilliseconds,
                }),
            });
      return new WorkerRuntime(
        context,
        logger,
        versionProvider,
        healthEndpoint,
        recognition,
        undefined,
        () => sweepCaptureLifecycle(database, logger).then(() => undefined),
        enrolItemPhotos,
      );
    },
    inject: [
      WORKER_TOKENS.correlationContext,
      WORKER_TOKENS.logger,
      WORKER_TOKENS.versionProvider,
      WORKER_TOKENS.healthEndpoint,
      WORKER_TOKENS.recognitionDispatcher,
      WORKER_TOKENS.database,
      WORKER_TOKENS.imageStorage,
    ],
  },
];

@Module({
  providers,
})
export class WorkerModule {}

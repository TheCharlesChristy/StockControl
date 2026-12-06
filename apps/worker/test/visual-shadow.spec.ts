import type { Kysely } from "kysely";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CorrelationContext, StructuredLogger } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";

import type { AnalyseSessionResult, CorePhotoResult } from "../src/recognition/core-client";
import type { RecognitionPipelineConfiguration } from "../src/recognition/recognition-configuration";
import {
  createVisualShadow,
  createVisualShadowFromConfiguration,
} from "../src/recognition/visual-shadow";

const loadVisualIndex = vi.hoisted(() => vi.fn());
vi.mock("../src/recognition/visual-index-store", () => ({ loadVisualIndex }));

const database = {} as Kysely<StockControlDatabase>;
const image = { ordinal: 1, bytes: Buffer.from("x"), mediaType: "image/jpeg" };

const photo = (overrides: Partial<CorePhotoResult> = {}): CorePhotoResult =>
  ({
    imageOrdinal: 1,
    embedding: { modelRevision: "model-a", vector: [1, 0] },
    ...overrides,
  }) as CorePhotoResult;

const analysed = (...photoResults: CorePhotoResult[]): AnalyseSessionResult => ({
  requestId: "r",
  modelManifestVersion: "m",
  photoResults,
});

describe("the own-photo match, run unseen", () => {
  const lines: Record<string, unknown>[] = [];
  const logger = new StructuredLogger(new CorrelationContext(), "worker-test", {
    // The logger nests a structured message under `event`; flatten it to read.
    write: (line) => {
      const { event } = JSON.parse(line) as { event: Record<string, unknown> };
      lines.push(event);
    },
  });
  const ready = (): Promise<{ ready: boolean; attempts: number; waitedMilliseconds: number }> =>
    Promise.resolve({ ready: true, attempts: 1, waitedMilliseconds: 0 });

  beforeEach(() => {
    lines.length = 0;
    loadVisualIndex.mockReset();
  });

  it("does nothing for no photographs, and does not wake anything", async () => {
    const wake = vi.fn(ready);
    const shadow = createVisualShadow({
      database,
      core: { analyseSession: vi.fn() },
      wake,
      logger,
    });

    await expect(shadow("r", [])).resolves.toEqual([]);
    expect(wake).not.toHaveBeenCalled();
  });

  it("names the single item a photograph looks like, and logs what it found", async () => {
    loadVisualIndex.mockResolvedValue([{ itemId: "item-1", vector: [1, 0] }]);
    const shadow = createVisualShadow({
      database,
      core: { analyseSession: vi.fn().mockResolvedValue(analysed(photo())) },
      wake: ready,
      logger,
    });

    const reports = await shadow("r", [image]);

    expect(reports).toEqual([
      {
        stage: "VisualExample",
        outcome: "Succeeded",
        imageOrdinal: 1,
        observations: ["Confident item-1@1.000"],
      },
    ]);
    expect(lines.find((line) => line.event === "recognition.visual_shadow")).toMatchObject({
      kind: "Confident",
      examples: 1,
      modelRevision: "model-a",
    });
  });

  // A box that looks like two held items must be reported as undecided, never
  // as the nearer of the two: this is the lookalike-carton case.
  it("reports a photograph that resembles two items as ambiguous", async () => {
    loadVisualIndex.mockResolvedValue([
      { itemId: "item-1", vector: [1, 0.01] },
      { itemId: "item-2", vector: [1, 0.02] },
    ]);
    const shadow = createVisualShadow({
      database,
      core: { analyseSession: vi.fn().mockResolvedValue(analysed(photo())) },
      wake: ready,
      logger,
    });

    const [report] = await shadow("r", [image]);

    expect(report?.observations[0]).toMatch(/^Ambiguous item-1@.* item-2@/u);
  });

  it("says why it could not decide when nothing is held yet", async () => {
    loadVisualIndex.mockResolvedValue([]);
    const shadow = createVisualShadow({
      database,
      core: { analyseSession: vi.fn().mockResolvedValue(analysed(photo())) },
      wake: ready,
      logger,
    });

    const [report] = await shadow("r", [image]);

    expect(report?.observations[0]).toBe("Indeterminate NoExamples");
  });

  it("loads the index once per model revision, however many photographs", async () => {
    loadVisualIndex.mockResolvedValue([]);
    const shadow = createVisualShadow({
      database,
      core: {
        analyseSession: vi
          .fn()
          .mockResolvedValue(
            analysed(
              photo({ imageOrdinal: 1 }),
              photo({ imageOrdinal: 2 }),
              photo({ imageOrdinal: 3, embedding: { modelRevision: "model-b", vector: [0, 1] } }),
            ),
          ),
      },
      wake: ready,
      logger,
    });

    await shadow("r", [image]);

    expect(loadVisualIndex).toHaveBeenCalledTimes(2);
  });

  it("reports a photograph the core could not embed as unavailable, not as a miss", async () => {
    const shadow = createVisualShadow({
      database,
      core: {
        analyseSession: vi.fn().mockResolvedValue(analysed(photo({ embedding: null }))),
      },
      wake: ready,
      logger,
    });

    const [report] = await shadow("r", [image]);

    expect(report).toMatchObject({ outcome: "Unavailable", imageOrdinal: 1 });
    expect(loadVisualIndex).not.toHaveBeenCalled();
  });

  it("gives up quietly when the sleeping core does not wake in time", async () => {
    const analyseSession = vi.fn();
    const shadow = createVisualShadow({
      database,
      core: { analyseSession },
      wake: () => Promise.resolve({ ready: false, attempts: 3, waitedMilliseconds: 30_000 }),
      logger,
    });

    const [report] = await shadow("r", [image]);

    expect(report).toMatchObject({ stage: "VisualExample", outcome: "Unavailable" });
    expect(analyseSession).not.toHaveBeenCalled();
  });

  // The job it rides on is a paid, user-initiated one; the match is an extra.
  it("never throws, and logs only the error's name", async () => {
    const shadow = createVisualShadow({
      database,
      core: {
        analyseSession: vi.fn().mockRejectedValue(new Error("https://user:secret@core failed")),
      },
      wake: ready,
      logger,
    });

    const [report] = await shadow("r", [image]);

    expect(report).toMatchObject({ outcome: "Unavailable" });
    const failure = lines.find((line) => line.event === "recognition.visual_shadow_failed");
    expect(failure).toMatchObject({ errorName: "Error" });
    expect(JSON.stringify(lines)).not.toContain("secret");
  });

  it("names a non-Error failure as Unknown", async () => {
    const shadow = createVisualShadow({
      database,
      core: { analyseSession: vi.fn().mockRejectedValue("boom") },
      wake: ready,
      logger,
    });

    await shadow("r", [image]);

    expect(lines.find((line) => line.event === "recognition.visual_shadow_failed")).toMatchObject({
      errorName: "Unknown",
    });
  });
});

describe("createVisualShadowFromConfiguration", () => {
  const configuration = (
    recognitionCoreUrl: string | undefined,
  ): RecognitionPipelineConfiguration => ({
    braveSearchApiKey: undefined,
    webFetchTimeoutMilliseconds: 1_000,
    recognitionCoreUrl,
    recognitionCoreTimeoutMilliseconds: 1_000,
    recognitionServiceWakeMilliseconds: 1,
  });
  const logger = new StructuredLogger(new CorrelationContext(), "worker-test", {
    write: () => undefined,
  });

  it("is off when recognition-core is not configured", () => {
    expect(createVisualShadowFromConfiguration(configuration(undefined), database, logger)).toBe(
      undefined,
    );
  });

  it("is on, and degrades to unavailable, when the core cannot be reached", async () => {
    const shadow = createVisualShadowFromConfiguration(
      configuration("http://127.0.0.1:1"),
      database,
      logger,
    );

    const reports = await shadow?.("r", [image]);

    expect(reports).toEqual([expect.objectContaining({ outcome: "Unavailable" })]);
  });
});

import fs from "node:fs";
import path from "node:path";

import { chromium, type Browser } from "@playwright/test";

import { buildCameraFeed, type CameraScene } from "./camera.js";
import { account, settings, type Role } from "./config.js";
import { releaseEngineer, takeEngineer } from "./lanes.js";
import { Prep } from "./prep.js";
import { pendingCleanups, runCleanups } from "./scenes.js";
import { Recording, type VideoMeta } from "./recorder.js";

/** Opens a signed-in session for another role while the scene is being set. */
export type SignInAs = (role: Role) => Promise<Prep>;

export interface Scene {
  /** What the camera is pointed at, for a video that scans a barcode. */
  readonly camera?: CameraScene;
}

export interface VideoSpec<S extends Scene> extends VideoMeta {
  readonly roleKey: Role;
  /** Puts jobs or a van on an engineer while someone else's video is the subject. See lanes.ts. */
  readonly usesEngineer?: boolean;
  /** Spends AI credit, so it is skipped when TRAINING_AI is 0. */
  readonly requiresAi?: boolean;
  /** Start on the sign-in page, so the video shows signing in. */
  readonly startsSignedOut?: boolean;
  /** Runs off camera before the recording, to put the app in a known state. */
  readonly setup?: (as: SignInAs) => Promise<S>;
  /** The page the recording starts on once the person is signed in. */
  readonly startPath: string;
  readonly run: (rec: Recording, scene: S) => Promise<void>;
}

export interface TrainingVideo extends VideoMeta {
  readonly requiresAi: boolean;
  readonly usesEngineer: boolean;
  readonly record: () => Promise<void>;
}

export function defineVideo<S extends Scene = Scene>(spec: VideoSpec<S>): TrainingVideo {
  return {
    id: spec.id,
    title: spec.title,
    role: spec.role,
    viewport: spec.viewport,
    summary: spec.summary,
    requiresAi: spec.requiresAi === true,
    usesEngineer: spec.roleKey === "engineer" || spec.usesEngineer === true,
    record: async () => {
      const lane =
        spec.roleKey === "engineer" || spec.usesEngineer === true
          ? await takeEngineer()
          : undefined;
      try {
        await recordVideo(spec);
      } finally {
        await takeAway();
        if (lane !== undefined) {
          releaseEngineer(lane);
        }
      }
    },
  };
}

/** Removes what this video made, so the next video on the same engineer starts clean. */
async function takeAway(): Promise<void> {
  if (pendingCleanups() === 0) {
    return;
  }
  const browser = await chromium.launch(launchOptions([]));
  try {
    const office = await Prep.signIn(browser, "office");
    await runCleanups(office);
  } catch {
    /* The next run's start-up sweep gets anything left. */
  } finally {
    await closeQuietly(browser);
  }
}

async function recordVideo<S extends Scene>(spec: VideoSpec<S>): Promise<void> {
  /* Scene-setting and signing in happen in one throwaway browser. */
  const setupBrowser = await chromium.launch(launchOptions([]));
  const opened: Prep[] = [];
  let scene: S;
  let storageState: Awaited<ReturnType<Prep["storageState"]>> | undefined;
  try {
    const as: SignInAs = async (role) => {
      const prep = await Prep.signIn(setupBrowser, role);
      opened.push(prep);
      return prep;
    };
    scene = spec.setup === undefined ? ({} as S) : await spec.setup(as);
    if (spec.startsSignedOut !== true) {
      const own = await Prep.signIn(setupBrowser, spec.roleKey);
      opened.push(own);
      storageState = await own.storageState();
    }
  } finally {
    await setupBrowser.close();
  }

  const feed = scene.camera === undefined ? undefined : await buildCameraFeed(scene.camera);
  const browser = await chromium.launch(
    launchOptions(
      feed === undefined
        ? []
        : [
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            `--use-file-for-fake-video-capture=${feed}`,
          ],
    ),
  );
  let rec: Recording | undefined;
  try {
    rec = await Recording.open({
      browser,
      meta: spec,
      ...(storageState === undefined ? {} : { storageState }),
    });
    await rec.go(spec.startsSignedOut === true ? "/sign-in" : spec.startPath);
    rec.begin();
    await spec.run(rec, scene);
    await rec.finish();
  } catch (error: unknown) {
    await keepFailure(rec, spec.id);
    throw error;
  } finally {
    await closeQuietly(browser);
  }
}

function launchOptions(args: readonly string[]): { executablePath?: string; args: string[] } {
  const executable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?.trim();
  return {
    args: [...args],
    ...(executable === undefined || executable === "" ? {} : { executablePath: executable }),
  };
}

/** A video that went wrong is kept as evidence, never published as if it were good. */
async function keepFailure(rec: Recording | undefined, id: string): Promise<void> {
  if (rec === undefined) {
    return;
  }
  const folder = path.join(settings.outputDir, "failed");
  fs.mkdirSync(folder, { recursive: true });
  await rec.page.screenshot({ path: path.join(folder, `${id}.png`) }).catch(() => undefined);
}

async function closeQuietly(browser: Browser): Promise<void> {
  await browser.close().catch(() => undefined);
}

export { account };

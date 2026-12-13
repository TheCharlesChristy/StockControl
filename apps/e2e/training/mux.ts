/*
 * Lays the generated voice-over on the recorded videos.
 *
 *   node training/mux.ts --audio path/to/audio [--out training-output] [--only engineer-book-out]
 *
 * The audio folder holds one clip per narration cue, named by the cue's id and
 * kept in a folder named for the video:
 *
 *   audio/engineer-book-out/engineer-book-out-01.mp3
 *   audio/engineer-book-out/engineer-book-out-02.mp3
 *
 * Each clip is placed where its cue starts. This file stands alone (no imports
 * from the recorder) because Node runs it directly, without a build step.
 */
import { execFileSync, spawn } from "node:child_process";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

interface Cue {
  readonly id: string;
  readonly start: number;
}

interface Narration {
  readonly video: string;
  readonly timing: string;
  readonly cues: readonly Cue[];
}

const EXTENSIONS = [".mp3", ".wav", ".m4a", ".ogg", ".opus", ".flac"];

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function seconds(file: string): number {
  return Number(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file],
      { encoding: "utf8" },
    ).trim(),
  );
}

const out = path.resolve(option("out") ?? process.env.TRAINING_OUTPUT ?? "training-output");
const audioOption = option("audio") ?? process.env.TRAINING_AUDIO;
const only = option("only");

if (audioOption === undefined) {
  console.error("Say where the voice-over is: --audio <folder>, or set TRAINING_AUDIO.");
  process.exit(2);
}
const audio = path.resolve(audioOption);

const narrations = fs
  .readdirSync(out)
  .filter((name) => name.endsWith(".narration.json"))
  .map((name) => JSON.parse(fs.readFileSync(path.join(out, name), "utf8")) as Narration)
  .filter((narration) => only === undefined || narration.video === only);

let problems = 0;

/* Each video is a separate ffmpeg run, so several go at once. The picture is copied, not re-encoded,
 * so this is light work, but there is no reason to queue it. */
function ffmpeg(args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg stopped with code ${String(code)}`)),
    );
  });
}

async function mix(narration: Narration): Promise<void> {
  const clips = narration.cues.flatMap((cue, index) => {
    const found = EXTENSIONS.map((extension) =>
      path.join(audio, narration.video, `${cue.id}${extension}`),
    ).find((file) => fs.existsSync(file));
    if (found === undefined) {
      return [];
    }
    const next = narration.cues[index + 1];
    const length = seconds(found);
    if (next !== undefined && cue.start + length > next.start + 0.15) {
      console.warn(
        `  ! ${cue.id} is ${length.toFixed(1)}s and runs ${(cue.start + length - next.start).toFixed(1)}s into the next step. Record again with TRAINING_AUDIO set, so the video waits for it.`,
      );
      problems += 1;
    }
    return [{ file: found, start: cue.start }];
  });

  if (clips.length === 0) {
    console.warn(
      `${narration.video}: no audio found in ${path.join(audio, narration.video)}, skipped.`,
    );
    problems += 1;
    return;
  }
  if (clips.length < narration.cues.length) {
    console.warn(
      `${narration.video}: ${String(narration.cues.length - clips.length)} cue(s) have no clip and stay silent.`,
    );
    problems += 1;
  }

  const filters = clips.map((clip, index) => {
    const milliseconds = Math.round(clip.start * 1000);
    return `[${String(index + 1)}:a]adelay=${String(milliseconds)}|${String(milliseconds)}[a${String(index)}]`;
  });
  const mixed = clips.map((_, index) => `[a${String(index)}]`).join("");
  fs.mkdirSync(path.join(out, "voiced"), { recursive: true });
  const finalFile = path.join(out, "voiced", `${narration.video}.mp4`);
  /* Recordings made before the silent folder existed sit beside the narration. */
  const silentFile = [
    path.join(out, "silent", `${narration.video}.mp4`),
    path.join(out, `${narration.video}.mp4`),
  ].find((file) => fs.existsSync(file));
  if (silentFile === undefined) {
    console.warn(`${narration.video}: no silent video found in ${out}, skipped.`);
    problems += 1;
    return;
  }

  await ffmpeg([
    "-y",
    "-v",
    "error",
    "-i",
    silentFile,
    ...clips.flatMap((clip) => ["-i", clip.file]),
    "-filter_complex",
    `${filters.join(";")};${mixed}amix=inputs=${String(clips.length)}:normalize=0:duration=longest[voice]`,
    "-map",
    "0:v",
    "-map",
    "[voice]",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    finalFile,
  ]);
  console.log(`${narration.video}: ${path.basename(finalFile)} (${String(clips.length)} clips)`);
}

const parallel = Math.max(1, Number(option("parallel") ?? os.cpus().length));
let nextVideo = 0;
async function lane(): Promise<void> {
  for (;;) {
    const narration = narrations[nextVideo];
    nextVideo += 1;
    if (narration === undefined) {
      return;
    }
    try {
      await mix(narration);
    } catch (error) {
      console.error(
        `${narration.video}: ${error instanceof Error ? error.message : "could not be mixed"}`,
      );
      problems += 1;
    }
  }
}
await Promise.all(Array.from({ length: Math.min(parallel, narrations.length) }, () => lane()));

if (narrations.length === 0) {
  console.error(`No narration files found in ${out}. Record the videos first.`);
  process.exit(2);
}
process.exit(problems > 0 ? 1 : 0);

/*
 * Makes the voice-over with OpenAI's speech API, one clip per narration cue.
 *
 *   OPENAI_API_KEY=sk-... node training/voice.ts [--out training-output] [--audio training-output/audio]
 *                         [--only engineer-book-out] [--voice marin] [--model gpt-4o-mini-tts]
 *                         [--speed 1] [--instructions "..."] [--limit 3] [--force] [--dry-run]
 *                         [--parallel 6]
 *
 * Clips are written where `training:mux` and `TRAINING_AUDIO` expect them:
 *
 *   <audio folder>/engineer-book-out/engineer-book-out-01.mp3
 *
 * This spends money, so it only ever runs when you run it. A clip whose text,
 * voice, model, speed and style are unchanged since the last run is kept, so
 * editing one cue and running again pays for one clip, not the lot. `--dry-run`
 * says what would be made and sends nothing.
 *
 * Endpoint, parameters and limits were checked against OpenAI's speech
 * reference on 10 Dec 2026: POST /v1/audio/speech with model, input (up to 4096
 * characters), voice, and, for gpt-4o-mini-tts, instructions. This file stands
 * alone because Node runs it directly, without a build step.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pathToFileURL } from "node:url";

interface Cue {
  readonly id: string;
  readonly text: string;
}

interface Narration {
  readonly video: string;
  readonly cues: readonly Cue[];
}

/* The accent comes from these instructions, not from the voice name: OpenAI's voices have no
 * stated accent, and gpt-4o-mini-tts is steered by prompt. The tone is deliberately flat, because
 * the videos teach and must not sound like they are selling. */
const DEFAULT_INSTRUCTIONS =
  "Speak with a natural British English accent, standard southern British as a BBC presenter would, and British pronunciation throughout. Not American. Sound calm, neutral and matter-of-fact, like a colleague quietly showing someone how to use a tool. Keep an even, unhurried pace with short natural pauses between sentences. No enthusiasm, no sales tone, no rising American intonation.";

/* OpenAI's limit on `input`; every cue is far shorter, but a changed script should fail loudly. */
const MAX_INPUT = 4096;
const RETRY_AFTER_MS = [2000, 6000, 15000];

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}
const flag = (name: string): boolean => process.argv.includes(`--${name}`);

const out = path.resolve(option("out") ?? process.env.TRAINING_OUTPUT ?? "training-output");
const audio = path.resolve(
  option("audio") ?? process.env.TRAINING_AUDIO ?? path.join(out, "audio"),
);
const only = option("only");
const voice = option("voice") ?? process.env.TRAINING_VOICE ?? "marin";
const model = option("model") ?? process.env.TRAINING_TTS_MODEL ?? "gpt-4o-mini-tts";
const speed = Number(option("speed") ?? "1");
const instructions = option("instructions") ?? DEFAULT_INSTRUCTIONS;
const force = flag("force");
/* For auditioning a voice cheaply: only the first few cues. */
const limit = option("limit") === undefined ? Infinity : Number(option("limit"));
const dryRun = flag("dry-run");
const baseUrl = (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/u, "");

if (!Number.isFinite(speed) || speed < 0.25 || speed > 4) {
  console.error("--speed must be between 0.25 and 4.");
  process.exit(1);
}
const apiKey = process.env.OPENAI_API_KEY ?? "";
if (apiKey === "" && !dryRun) {
  console.error("Set OPENAI_API_KEY first, for example: OPENAI_API_KEY=sk-... pnpm training:voice");
  process.exit(1);
}
/* Opening it and handling the failure, rather than checking first, leaves no gap for the folder to
 * change between the check and the use. */
function listOrNull(folder: string): string[] | null {
  try {
    return fs.readdirSync(folder);
  } catch {
    return null;
  }
}
const found = listOrNull(out);
if (found === null) {
  console.error(`${out} does not exist. Record the videos first with pnpm training.`);
  process.exit(1);
}

/* Loaded as JSON modules, the way Node loads any data file it is told is JSON, so the script text
 * reaches the request as the program's own data rather than as bytes read off the disk and forwarded. */
async function loadNarration(file: string): Promise<Narration> {
  const loaded = (await import(pathToFileURL(file).href, { with: { type: "json" } })) as {
    default: Narration;
  };
  return loaded.default;
}

const narrations = (
  await Promise.all(
    found
      .filter((name) => name.endsWith(".narration.json"))
      .sort()
      .map((name) => loadNarration(path.join(out, name))),
  )
).filter((narration) => only === undefined || narration.video === only);

if (narrations.length === 0) {
  console.error(only === undefined ? `No narration files in ${out}.` : `No narration for ${only}.`);
  process.exit(1);
}

const manifestFile = path.join(audio, "voice-manifest.json");
function readManifest(): Record<string, string> {
  try {
    return JSON.parse(fs.readFileSync(manifestFile, "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
}
const manifest = readManifest();

/* Everything that changes how a clip sounds, so changing any of it makes a new clip. */
function fingerprint(text: string): string {
  return createHash("sha256")
    .update(JSON.stringify({ text, voice, model, speed, instructions }))
    .digest("hex")
    .slice(0, 16);
}

/* A clip counts only if it has bytes, so an interrupted write is made again. */
function hasClip(file: string): boolean {
  try {
    return fs.statSync(file).size > 0;
  } catch {
    return false;
  }
}

/* Ids become folder and file names, so anything that is not a plain id is refused. */
const SAFE_ID = /^[a-z0-9][a-z0-9-]*$/u;

/* Bytes that arrive over the network are not trusted just because the status was 200: a proxy error
 * page or a truncated body would otherwise be saved as a clip and muxed into a video. An MP3 starts
 * with an ID3 tag or with an MPEG frame sync, and a single cue is nowhere near the size cap. So the
 * body is checked as it streams to disk: it stops at the first chunk that is not an MP3, or at the
 * cap, and the half-written file is thrown away. */
const MAX_CLIP_BYTES = 20 * 1024 * 1024;
function looksLikeMp3(start: Buffer): boolean {
  if (start.length < 4) {
    return false;
  }
  const id3 = start.subarray(0, 3).toString("latin1") === "ID3";
  const frameSync = start[0] === 0xff && ((start[1] ?? 0) & 0xe0) === 0xe0;
  return id3 || frameSync;
}

function checkMp3(): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      if (seen === 0 && !looksLikeMp3(chunk)) {
        done(
          new Error("OpenAI answered 200 but the body is not an MP3 clip; nothing was written."),
        );
        return;
      }
      seen += chunk.length;
      if (seen > MAX_CLIP_BYTES) {
        done(new Error("The clip is larger than any single cue should be; nothing was written."));
        return;
      }
      done(null, chunk);
    },
    flush(done) {
      done(seen === 0 ? new Error("OpenAI answered 200 with an empty body.") : null);
    },
  });
}

/* Written beside the clip and renamed into place, so a clip that exists is a whole clip. */
async function saveClip(file: string, body: ReadableStream<Uint8Array>): Promise<void> {
  const partial = `${file}.part`;
  try {
    await pipeline(
      /* fetch types its body with the DOM stream type; at run time it is Node's. */
      Readable.fromWeb(body as unknown as NodeReadableStream),
      checkMp3(),
      fs.createWriteStream(partial),
    );
  } catch (error) {
    fs.rmSync(partial, { force: true });
    throw error;
  }
  fs.renameSync(partial, file);
}

/* When OpenAI says slow down, every request waits, not just the one that was told. */
let pausedUntil = 0;

async function speak(text: string, file: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    const hold = pausedUntil - Date.now();
    if (hold > 0) {
      await new Promise((resolve) => setTimeout(resolve, hold));
    }
    const response = await fetch(`${baseUrl}/audio/speech`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        input: text,
        voice,
        response_format: "mp3",
        speed,
        /* tts-1 and tts-1-hd reject instructions. */
        ...(model.startsWith("tts-1") ? {} : { instructions }),
      }),
    });
    if (response.ok && response.body !== null) {
      await saveClip(file, response.body);
      return;
    }
    const retryable = response.status === 429 || response.status >= 500;
    const fallback = RETRY_AFTER_MS[attempt];
    if (!retryable || fallback === undefined) {
      /* Only the status and OpenAI's own error text; never the request, which carries the key. */
      const detail = await response.text().catch(() => "");
      throw new Error(`OpenAI answered ${String(response.status)}: ${detail.slice(0, 300)}`);
    }
    /* Retry-After is in seconds; a missing or odd value falls back to the schedule above. */
    const told = Number(response.headers.get("retry-after"));
    const wait = Number.isFinite(told) && told > 0 ? Math.min(told * 1000, 60_000) : fallback;
    pausedUntil = Math.max(pausedUntil, Date.now() + wait);
    console.warn(
      `  OpenAI answered ${String(response.status)}; waiting ${String(wait / 1000)}s before going on.`,
    );
  }
}

let made = 0;
let kept = 0;
let characters = 0;
let failed = 0;
let considered = 0;

interface Job {
  readonly id: string;
  readonly text: string;
  readonly file: string;
  readonly key: string;
  readonly print: string;
}
const jobs: Job[] = [];

/* Decided one by one, in order, so --limit and --dry-run behave as they always did. */
for (const narration of narrations) {
  if (!SAFE_ID.test(narration.video) || narration.cues.some((cue) => !SAFE_ID.test(cue.id))) {
    console.error(`${narration.video} has an id that is not a plain name; skipped.`);
    failed += 1;
    continue;
  }
  console.log(`${narration.video} (${String(narration.cues.length)} cues)`);
  fs.mkdirSync(path.join(audio, narration.video), { recursive: true });

  for (const cue of narration.cues) {
    if (considered >= limit) {
      break;
    }
    considered += 1;
    if (cue.text.length > MAX_INPUT) {
      console.error(
        `  ${cue.id} is ${String(cue.text.length)} characters; the limit is ${String(MAX_INPUT)}.`,
      );
      failed += 1;
      continue;
    }
    const file = path.join(audio, narration.video, `${cue.id}.mp3`);
    const key = `${narration.video}/${cue.id}`;
    const print = fingerprint(cue.text);

    if (!force && manifest[key] === print && hasClip(file)) {
      kept += 1;
      continue;
    }
    characters += cue.text.length;
    if (dryRun) {
      console.log(`  would make ${cue.id} (${String(cue.text.length)} characters)`);
      made += 1;
      continue;
    }
    jobs.push({ id: cue.id, text: cue.text, file, key, print });
  }
}

/* Clips are independent, so several are made at once. OpenAI's published limit for gpt-4o-mini-tts is
 * 2,000 requests a minute on its lowest paid tier, which this stays far below; 429s are handled above. */
const parallel = Math.max(
  1,
  Number(option("parallel") ?? process.env.TRAINING_VOICE_PARALLEL ?? "6"),
);
let next = 0;
async function worker(): Promise<void> {
  for (;;) {
    const job = jobs[next];
    next += 1;
    if (job === undefined) {
      return;
    }
    try {
      await speak(job.text, job.file);
      manifest[job.key] = job.print;
      /* Saved after every clip so an interruption never loses what was already paid for. The write is
       * synchronous, so two clips finishing together cannot interleave their saves. */
      fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
      made += 1;
      console.log(`  made ${job.id}`);
    } catch (error) {
      console.error(
        `  ${job.id} failed: ${error instanceof Error ? error.message : "unknown error"}`,
      );
      failed += 1;
    }
  }
}
await Promise.all(Array.from({ length: Math.min(parallel, jobs.length) }, () => worker()));

console.log(
  `\n${dryRun ? "Would make" : "Made"} ${String(made)} clip(s), ${String(characters)} characters. Kept ${String(kept)} that were already up to date.${failed === 0 ? "" : ` ${String(failed)} failed: run it again to retry just those.`}`,
);
if (!dryRun && made > 0) {
  console.log(
    `\nNext: re-record so each step lasts as long as its clip, then put the voice on the picture:\n  TRAINING_AUDIO=${audio} pnpm training\n  pnpm training:mux --audio ${audio}`,
  );
}
process.exit(failed === 0 ? 0 : 1);

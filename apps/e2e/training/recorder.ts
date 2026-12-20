import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";

import { cursorScript, humanise, smoothScroll, spotlight } from "../walkthrough/human.js";
import { settings, type Role } from "./config.js";
import { Prep } from "./prep.js";

/*
 * Records one training video and the voice-over that goes with it.
 *
 * The idea that makes the two line up: every narrated step is written as
 * `say("what the voice says", () => doTheThing())`. The step starts, the voice
 * would start with it, and the next step is not allowed to begin until the voice
 * would have finished. So the picture is never ahead of the words, and the cue
 * times in the narration file are simply when each step began.
 *
 * "Would have" is an estimate (words per minute) until the real voice-over
 * exists. Put the generated clips in TRAINING_AUDIO and record again, and each
 * step then lasts exactly as long as its real clip.
 */

export interface Cue {
  readonly id: string;
  readonly text: string;
  /** Seconds from the start of the video to when the voice starts. */
  readonly start: number;
  /** Seconds from the start of the video to when the voice stops. */
  readonly end: number;
  readonly words: number;
}

const AUDIO_EXTENSIONS = [".mp3", ".wav", ".m4a", ".ogg", ".opus", ".flac"];
/** Silence between one spoken step and the next, so they do not run together. */
const GAP_MS = 400;
/** The voice starts a moment before the action it describes. */
const LEAD_IN_MS = 450;
const MAX_CUE_CHARACTERS = 320;

export interface VideoMeta {
  readonly id: string;
  readonly title: string;
  readonly role: string;
  readonly viewport: "desktop" | "phone";
  readonly summary: string;
}

export interface OpenOptions {
  readonly browser: Browser;
  readonly meta: VideoMeta;
  /** Cookies from an earlier, unrecorded sign-in; leave out to start signed out. */
  readonly storageState?: Awaited<ReturnType<BrowserContext["storageState"]>>;
}

function wordCount(text: string): number {
  return text.split(/\s+/u).filter((word) => word.length > 0).length;
}

/** What a text-to-speech voice cannot read aloud sensibly, or that breaks a provider's input. */
export function checkNarration(text: string): void {
  if (text.length > MAX_CUE_CHARACTERS) {
    throw new Error(
      `Narration is ${String(text.length)} characters (limit ${String(MAX_CUE_CHARACTERS)}): ${text}`,
    );
  }
  const forbidden = /[*_#`~<>[\]{}|\\=@&/£$€%]|https?:|\d{4,}/u.exec(text);
  if (forbidden !== null) {
    throw new Error(
      `Narration has "${forbidden[0]}", which a voice reads badly. Write it out in words ("pounds", "and", "per cent"): ${text}`,
    );
  }
}

/** A rough speaking time: the words at the chosen rate, plus a breath at each stop. */
export function estimateSpeechSeconds(text: string): number {
  const base = (wordCount(text) / settings.wordsPerMinute) * 60;
  const stops =
    (text.match(/[.!?]/gu)?.length ?? 0) * 0.25 + (text.match(/[,;:]/gu)?.length ?? 0) * 0.12;
  return base + stops + 0.3;
}

function audioSeconds(file: string): number {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file],
    { encoding: "utf8" },
  );
  return Number(out.trim());
}

function findClip(videoId: string, cueId: string): string | undefined {
  if (settings.audioDir === undefined) {
    return undefined;
  }
  for (const extension of AUDIO_EXTENSIONS) {
    const file = path.join(settings.audioDir, videoId, `${cueId}${extension}`);
    if (fs.existsSync(file)) {
      return file;
    }
  }
  return undefined;
}

export class Recording {
  readonly cues: Cue[] = [];
  private begun = 0;
  private audioClips = 0;

  private constructor(
    readonly page: Page,
    readonly meta: VideoMeta,
    private readonly context: BrowserContext,
    private readonly rawDir: string,
    private readonly recordingStarted: number,
  ) {}

  static async open(options: OpenOptions): Promise<Recording> {
    const { browser, meta } = options;
    const phone = meta.viewport === "phone";
    const rawDir = path.join(settings.outputDir, ".raw", meta.id);
    fs.rmSync(rawDir, { recursive: true, force: true });
    fs.mkdirSync(rawDir, { recursive: true });

    const size = phone ? { width: 390, height: 844 } : { width: 1280, height: 720 };
    /*
     * The recording is the size of the screen. Asking for a bigger one does not
     * make it sharper: the browser puts the page in the top-left corner of a
     * grey canvas, so a phone video was a quarter picture and three quarters
     * grey. A phone is enlarged afterwards instead (see `finish`).
     */
    const video = size;
    const context = await browser.newContext({
      baseURL: settings.baseUrl,
      viewport: size,
      recordVideo: { dir: rawDir, size: video },
      locale: "en-GB",
      timezoneId: "Europe/London",
      permissions: ["camera"],
      ...(options.storageState === undefined ? {} : { storageState: options.storageState }),
      ...(phone
        ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
        : { deviceScaleFactor: 1 }),
    });
    await context.addInitScript(cursorScript(phone));
    /* The video's first frame is the moment the page is made. */
    const recordingStarted = Date.now();
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    humanise(page);
    return new Recording(page, meta, context, rawDir, recordingStarted);
  }

  get phone(): boolean {
    return this.meta.viewport === "phone";
  }

  /** Seconds since the video's first frame that counts. */
  private now(): number {
    return (Date.now() - this.begun) / 1000;
  }

  /**
   * Everything before this call is cut from the video, so what is loading or
   * signing in off camera never reaches a viewer.
   */
  begin(): void {
    this.begun = Date.now();
    this.cutAt = (Date.now() - this.recordingStarted) / 1000;
  }

  private cutAt = 0;

  /**
   * Another person doing something off camera while this one is recorded, such
   * as the engineer counting a van on their phone. Close it when done.
   */
  async as(role: Role): Promise<Prep> {
    const browser = this.context.browser();
    if (browser === null) {
      throw new Error("The recording's browser is no longer open.");
    }
    return Prep.signIn(browser, role);
  }

  async wait(milliseconds: number): Promise<void> {
    await this.page.waitForTimeout(Math.round(milliseconds * settings.pace));
  }

  /**
   * One spoken step. The voice starts first, the action follows a moment later,
   * and the step lasts at least as long as the voice does.
   */
  async say(text: string, work?: () => Promise<void>): Promise<void> {
    checkNarration(text);
    const index = this.cues.length + 1;
    const id = `${this.meta.id}-${String(index).padStart(2, "0")}`;
    const clip = findClip(this.meta.id, id);
    if (clip !== undefined) {
      this.audioClips += 1;
    }
    const speech = clip === undefined ? estimateSpeechSeconds(text) : audioSeconds(clip);

    const started = Date.now();
    const start = this.now();
    this.cues.push({ id, text, start, end: start + speech, words: wordCount(text) });

    if (work !== undefined) {
      await this.page.waitForTimeout(LEAD_IN_MS);
      await work();
    }
    const remaining = speech * 1000 + GAP_MS - (Date.now() - started);
    if (remaining > 0) {
      await this.page.waitForTimeout(remaining);
    }
  }

  async go(target: string): Promise<void> {
    await this.page.goto(target);
    await this.page.waitForLoadState("load");
    await this.settle();
  }

  /** Waits for the spinners that follow a page load to go. */
  async settle(): Promise<void> {
    await this.page
      .locator('[aria-busy="true"], [role="progressbar"]')
      .first()
      .waitFor({ state: "detached", timeout: 10_000 })
      .catch(() => undefined);
  }

  /** Glides the pointer (or a finger, on a phone) to a control and presses it. */
  async tap(target: Locator): Promise<void> {
    await target.click();
  }

  async type(target: Locator, text: string): Promise<void> {
    await target.fill(text);
  }

  /** Dims the page except one thing, for a moment, so the voice can point at it. */
  async spotlight(target: Locator, milliseconds = 2200): Promise<void> {
    await spotlight(this.page, target, milliseconds);
  }

  /** Eases the page down, so a viewer can follow it. A negative number scrolls up. */
  async scroll(pixels: number): Promise<void> {
    await smoothScroll(this.page, pixels);
  }

  /**
   * Closes the browser and writes everything: the video (cut to start at
   * `begin`), a poster picture, and the narration in three forms.
   */
  async finish(): Promise<{ readonly durationSeconds: number }> {
    await this.wait(1800);
    const lastEnd = this.cues.reduce((latest, cue) => Math.max(latest, cue.end), 0);
    const durationSeconds = Math.max(this.now(), lastEnd + 1);
    const video = this.page.video();
    await this.context.close();
    if (video === null) {
      throw new Error("The browser did not record a video.");
    }
    const folder = settings.outputDir;
    fs.mkdirSync(folder, { recursive: true });
    const raw = path.join(this.rawDir, `${this.meta.id}.webm`);
    await video.saveAs(raw);
    await video.delete().catch(() => undefined);

    /* Silent videos have a folder of their own, and the voiced ones another, so they are easy to tell apart. */
    fs.mkdirSync(path.join(folder, "silent"), { recursive: true });
    const mp4 = path.join(folder, "silent", `${this.meta.id}.mp4`);
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-v",
        "error",
        "-i",
        raw,
        "-ss",
        this.cutAt.toFixed(2),
        "-t",
        durationSeconds.toFixed(2),
        "-an",
        ...(this.meta.viewport === "phone" ? ["-vf", "scale=780:1688:flags=lanczos"] : []),
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "25",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        mp4,
      ],
      { stdio: "inherit" },
    );
    execFileSync("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-ss",
      String(Math.min(3, durationSeconds / 2)),
      "-i",
      mp4,
      "-frames:v",
      "1",
      "-q:v",
      "3",
      path.join(folder, `${this.meta.id}.poster.jpg`),
    ]);
    fs.rmSync(this.rawDir, { recursive: true, force: true });

    this.writeNarration(folder, durationSeconds);
    return { durationSeconds };
  }

  private writeNarration(folder: string, durationSeconds: number): void {
    const round = (value: number): number => Math.round(value * 100) / 100;
    const document = {
      video: this.meta.id,
      title: this.meta.title,
      role: this.meta.role,
      viewport: this.meta.viewport,
      summary: this.meta.summary,
      language: "en-GB",
      recordedAt: new Date().toISOString(),
      durationSeconds: round(durationSeconds),
      timing:
        this.audioClips === this.cues.length && this.cues.length > 0
          ? "measured from the voice-over clips"
          : `estimated at ${String(settings.wordsPerMinute)} words a minute`,
      cues: this.cues.map((cue) => ({
        id: cue.id,
        start: round(cue.start),
        end: round(cue.end),
        words: cue.words,
        text: cue.text,
      })),
    };
    fs.writeFileSync(
      path.join(folder, `${this.meta.id}.narration.json`),
      `${JSON.stringify(document, null, 2)}\n`,
    );
    fs.writeFileSync(
      path.join(folder, `${this.meta.id}.narration.txt`),
      `${this.cues.map((cue) => cue.text).join("\n\n")}\n`,
    );
    fs.writeFileSync(
      path.join(folder, `${this.meta.id}.vtt`),
      `WEBVTT\n\n${this.cues
        .map(
          (cue, index) =>
            `${String(index + 1)}\n${vttTime(cue.start)} --> ${vttTime(cue.end)}\n${cue.text}\n`,
        )
        .join("\n")}`,
    );
  }
}

function vttTime(seconds: number): string {
  const whole = Math.floor(seconds);
  const millis = Math.round((seconds - whole) * 1000);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const pad = (value: number, size = 2): string => String(value).padStart(size, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(millis, 3)}`;
}

interface StoredNarration {
  readonly video: string;
  readonly title: string;
  readonly role: string;
  readonly viewport: string;
  readonly summary: string;
  readonly durationSeconds: number;
  readonly timing: string;
  readonly cues: readonly {
    readonly id: string;
    readonly start: number;
    readonly end: number;
    readonly text: string;
  }[];
}

function clock(seconds: number): string {
  const whole = Math.round(seconds);
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * Rebuilds the two files that describe every video recorded so far: a
 * catalogue for whatever will show the videos in the app, and one readable
 * document of every voice-over for a person to review or paste into a provider.
 * Rebuilt from the narration files, so a re-recorded video simply replaces its
 * own entry.
 */
/* Run once after all videos, not by each: videos recorded together would read each other's half-written files. */
export function rebuildIndex(folder: string): void {
  const all = fs
    .readdirSync(folder)
    .filter((name) => name.endsWith(".narration.json"))
    .map((name) => JSON.parse(fs.readFileSync(path.join(folder, name), "utf8")) as StoredNarration);
  const roleOrder = ["Engineer", "Office", "Admin"];
  all.sort(
    (a, b) =>
      roleOrder.indexOf(a.role) - roleOrder.indexOf(b.role) || a.video.localeCompare(b.video),
  );

  fs.writeFileSync(
    path.join(folder, "catalogue.json"),
    `${JSON.stringify(
      all.map((entry) => ({
        id: entry.video,
        title: entry.title,
        role: entry.role,
        viewport: entry.viewport,
        summary: entry.summary,
        durationSeconds: entry.durationSeconds,
        video: `silent/${entry.video}.mp4`,
        poster: `${entry.video}.poster.jpg`,
        captions: `${entry.video}.vtt`,
        narration: `${entry.video}.narration.json`,
      })),
      null,
      2,
    )}\n`,
  );

  const lines = [
    "# Training videos: voice-over scripts",
    "",
    "One section per video. Each numbered line is one cue: generate one audio clip for it, named by the cue id.",
    "",
  ];
  for (const entry of all) {
    lines.push(
      `## ${entry.title}`,
      "",
      `${entry.role}, ${entry.viewport === "phone" ? "phone" : "desktop"}, ${clock(entry.durationSeconds)}. ${entry.summary}`,
      `File: \`silent/${entry.video}.mp4\`. Timing: ${entry.timing}.`,
      "",
    );
    for (const cue of entry.cues) {
      lines.push(`${clock(cue.start)} \`${cue.id}\`: ${cue.text}`, "");
    }
  }
  fs.writeFileSync(path.join(folder, "voice-over-scripts.md"), `${lines.join("\n")}\n`);
}

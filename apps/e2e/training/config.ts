import os from "node:os";
import path from "node:path";

/*
 * The settings are shared with the walkthrough on purpose: whoever has pointed
 * WALKTHROUGH_URL at staging should not have to say it again. TRAINING_* wins
 * where both are set.
 */
function env(name: string): string | undefined {
  const value = process.env[`TRAINING_${name}`] ?? process.env[`WALKTHROUGH_${name}`];
  return value === undefined || value.trim() === "" ? undefined : value.trim();
}

export const settings = {
  baseUrl: (env("URL") ?? "http://localhost:5173").replace(/\/+$/, ""),
  password: env("PASSWORD") ?? "demo-password",
  admin: env("ADMIN") ?? "admin.owner",
  office: env("OFFICE") ?? "office.desk",
  engineer: env("ENGINEER") ?? "engineer.one",
  /** The paid AI steps (the Assistant, "Read this invoice") run unless this is "0". */
  ai: env("AI") !== "0",
  /** Multiplies every pause that is not narration. 0.5 is twice as fast. */
  pace: Number(env("PACE") ?? "1"),
  /**
   * How fast the voice is assumed to speak. A step stays on screen at least as
   * long as its narration takes at this rate, so slow it down for a slow voice.
   */
  wordsPerMinute: Number(process.env.TRAINING_WPM ?? "150"),
  outputDir: path.resolve(
    import.meta.dirname,
    "..",
    process.env.TRAINING_OUTPUT ?? "training-output",
  ),
  /**
   * A folder of the voice-over you generated: `<video id>/<cue id>.mp3` (or
   * .wav, .m4a, .ogg). When a clip is there its real length decides how long
   * that step stays on screen, instead of the estimate.
   */
  audioDir:
    process.env.TRAINING_AUDIO === undefined || process.env.TRAINING_AUDIO === ""
      ? undefined
      : path.resolve(process.cwd(), process.env.TRAINING_AUDIO),
  /** How many videos are recorded at once. Each one is a real browser, so this is bounded by the machine. */
  workers: Math.max(
    1,
    Number(env("WORKERS") ?? Math.min(4, Math.max(1, Math.floor(os.cpus().length / 2)))),
  ),
  /** Stamps every record a video creates so staging is easy to tidy. */
  stamp: new Date().toISOString().slice(5, 16).replace("T", " "),
};

export type Role = "admin" | "office" | "engineer";

/** Another engineer, for a second video recorded at the same moment: demo.engineer1 gives demo.engineer2. */
export function secondEngineer(): string | undefined {
  const named = env("ENGINEER2");
  if (named !== undefined) {
    return named;
  }
  const first = settings.engineer;
  const swapped = first
    .replace(/1$/u, "2")
    .replace(/one$/iu, (word) => (word === "ONE" ? "TWO" : word[0] === "O" ? "Two" : "two"));
  return swapped === first ? undefined : swapped;
}

/*
 * Which engineer this process is using right now. Videos recorded at the same time must not share
 * one: an engineer's own jobs are capped at three on the scan sheet, and one video's tidy-up would
 * close another's job. The runner sets this when it takes a lane (see lanes.ts).
 */
let engineerInUse: string | undefined;

export function useEngineer(username: string | undefined): void {
  engineerInUse = username;
}

export function account(role: Role): { readonly username: string; readonly password: string } {
  return {
    username: role === "engineer" ? (engineerInUse ?? settings.engineer) : settings[role],
    password: settings.password,
  };
}

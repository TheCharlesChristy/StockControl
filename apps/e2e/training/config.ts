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
  /** Stamps every record a video creates so staging is easy to tidy. */
  stamp: new Date().toISOString().slice(5, 16).replace("T", " "),
};

export type Role = "admin" | "office" | "engineer";

export function account(role: Role): { readonly username: string; readonly password: string } {
  return { username: settings[role], password: settings.password };
}

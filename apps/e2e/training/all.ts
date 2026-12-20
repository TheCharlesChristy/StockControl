/*
 * The whole pipeline in order, stopping at the first step that fails:
 *
 *   1. record every video, which also writes the narration scripts
 *   2. make the voice clips from those scripts (OPENAI_API_KEY, spends money)
 *   3. record again, so each step lasts as long as its real clip
 *   4. lay the voice on the picture
 *
 *   OPENAI_API_KEY=sk-... node training/all.ts [--reuse] [-- extra playwright arguments, e.g. -g engineer]
 *
 * Each step already runs its own work in parallel. `--reuse` skips step 1 when the narration scripts
 * from an earlier recording are there and the narration has not changed since, which saves one full
 * round of recording. Run by Node directly, without a build step, like voice.ts and mux.ts.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const reuse = args.includes("--reuse");
const split = args.indexOf("--");
const passThrough = split === -1 ? [] : args.slice(split + 1);

/* This package's own Playwright, not whichever one is first on the PATH: two versions refuse to run. */
const playwright = path.resolve(import.meta.dirname, "..", "node_modules", ".bin", "playwright");

const out = path.resolve(process.env.TRAINING_OUTPUT ?? "training-output");
const audio = path.resolve(process.env.TRAINING_AUDIO ?? path.join(out, "audio"));

if ((process.env.OPENAI_API_KEY ?? "") === "") {
  console.error("Set OPENAI_API_KEY first. The voice step spends money, so it needs your key.");
  process.exit(2);
}

function run(title: string, command: string, commandArgs: readonly string[], env = {}): void {
  console.log(`\n== ${title}`);
  const started = Date.now();
  const result = spawnSync(command, [...commandArgs], {
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) {
    console.error(`\n${title} did not finish, so the rest was not run.`);
    process.exit(result.status ?? 1);
  }
  console.log(`   done in ${String(Math.round((Date.now() - started) / 1000))}s`);
}

const record = ["test", "-c", "playwright.training.config.ts", "--trace", "off", ...passThrough];
const scripts =
  fs.existsSync(out) && fs.readdirSync(out).some((name) => name.endsWith(".narration.json"));

if (reuse && scripts) {
  console.log(
    "\n== Recording the first time: skipped (--reuse), using the narration already there",
  );
} else {
  run("Recording every video", playwright, record, { TRAINING_AUDIO: "" });
}
run("Making the voice", process.execPath, ["training/voice.ts", "--audio", audio]);
run("Recording again to the voice's timing", playwright, record, { TRAINING_AUDIO: audio });
run("Laying the voice on the video", process.execPath, ["training/mux.ts", "--audio", audio]);
console.log(
  `\nFinished. The voiced videos are in ${path.join(out, "voiced")}, the silent ones in ${path.join(out, "silent")}.`,
);

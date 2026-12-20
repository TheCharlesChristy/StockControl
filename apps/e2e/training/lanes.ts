import fs from "node:fs";
import path from "node:path";

import { secondEngineer, settings, useEngineer } from "./config.js";

/*
 * Videos are recorded several at a time, and the demo data has only two engineers. A video that
 * puts jobs or a van on an engineer takes that engineer for its whole run, so no two videos write
 * to the same person's job list at once. With two engineers, two such videos run side by side and
 * the rest wait their turn; videos for other roles never wait.
 *
 * A lock is a folder, because creating one either succeeds or fails and nothing else can sit
 * between the check and the claim. One left by a crashed run goes stale after twenty minutes.
 */
const STALE_MS = 20 * 60_000;
const folder = path.join(settings.outputDir, ".locks");

function lanes(): readonly string[] {
  const second = secondEngineer();
  return second === undefined ? [settings.engineer] : [settings.engineer, second];
}

export function clearLocks(): void {
  fs.rmSync(folder, { recursive: true, force: true });
}

function tryTake(username: string): boolean {
  fs.mkdirSync(folder, { recursive: true });
  const lock = path.join(folder, username);
  try {
    fs.mkdirSync(lock);
    return true;
  } catch {
    try {
      if (Date.now() - fs.statSync(lock).mtimeMs > STALE_MS) {
        fs.rmSync(lock, { recursive: true, force: true });
      }
    } catch {
      /* Released between the two calls, which is fine: the next pass takes it. */
    }
    return false;
  }
}

/** Waits for a free engineer, uses them for this process until `release`, and returns who it is. */
export async function takeEngineer(): Promise<string> {
  for (;;) {
    for (const username of lanes()) {
      if (tryTake(username)) {
        useEngineer(username);
        return username;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

export function releaseEngineer(username: string): void {
  fs.rmSync(path.join(folder, username), { recursive: true, force: true });
  useEngineer(undefined);
}

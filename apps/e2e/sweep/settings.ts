import path from "node:path";

/*
 * Reads the same WALKTHROUGH_* variables as the recorded walkthrough, so the
 * command that already works against staging works here too. SWEEP_* wins when
 * both are set.
 */
const env = (sweep: string, walkthrough: string, fallback: string): string =>
  process.env[sweep] ?? process.env[walkthrough] ?? fallback;

export type Role = "admin" | "office" | "engineer";

export const settings = {
  baseUrl: env("SWEEP_URL", "WALKTHROUGH_URL", "http://localhost:5173").replace(/\/+$/, ""),
  password: env("SWEEP_PASSWORD", "WALKTHROUGH_PASSWORD", "demo-password"),
  usernames: {
    admin: env("SWEEP_ADMIN", "WALKTHROUGH_ADMIN", "admin.owner"),
    office: env("SWEEP_OFFICE", "WALKTHROUGH_OFFICE", "office.desk"),
    engineer: env("SWEEP_ENGINEER", "WALKTHROUGH_ENGINEER", "engineer.one"),
  } satisfies Record<Role, string>,
  outputDir: path.resolve(import.meta.dirname, "..", process.env.SWEEP_OUTPUT ?? "sweep-output"),
} as const;

/** A role whose username is "skip" is left out of the run. */
export function skipped(role: Role): boolean {
  return settings.usernames[role].trim().toLowerCase() === "skip";
}

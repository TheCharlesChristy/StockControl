import path from "node:path";

export const settings = {
  baseUrl: (process.env.WALKTHROUGH_URL ?? "http://localhost:5173").replace(/\/+$/, ""),
  password: process.env.WALKTHROUGH_PASSWORD ?? "demo-password",
  admin: process.env.WALKTHROUGH_ADMIN ?? "admin.owner",
  office: process.env.WALKTHROUGH_OFFICE ?? "office.desk",
  engineer: process.env.WALKTHROUGH_ENGINEER ?? "engineer.one",
  /** Paid AI steps (the Assistant, "Read this invoice") run unless this is "0". */
  ai: process.env.WALKTHROUGH_AI !== "0",
  /** Multiplies every pause. 0.5 is twice as fast, 2 is twice as slow. */
  pace: Number(process.env.WALKTHROUGH_PACE ?? "1"),
  outputDir: path.resolve(
    import.meta.dirname,
    "..",
    process.env.WALKTHROUGH_OUTPUT ?? "walkthrough-output",
  ),
  /** Stamps the records the run creates so they are easy to find and delete. */
  stamp: new Date().toISOString().slice(5, 16).replace("T", " "),
};

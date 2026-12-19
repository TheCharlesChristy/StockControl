import fs from "node:fs";

import { settings } from "./settings.js";

/** A re-run starts clean, so a screenshot from the last run is never mistaken for this one's. */
export default function globalSetup(): void {
  fs.rmSync(settings.outputDir, { recursive: true, force: true });
  fs.mkdirSync(settings.outputDir, { recursive: true });
}

import fs from "node:fs";

import { settings } from "./config.js";
import { rebuildIndex } from "./recorder.js";

/** The catalogue and the voice-over script list every video, so they are written when all are done. */
export default function globalTeardown(): void {
  if (fs.existsSync(settings.outputDir)) {
    rebuildIndex(settings.outputDir);
  }
}

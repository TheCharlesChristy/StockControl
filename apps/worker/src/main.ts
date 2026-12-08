import { describeBootstrapFailure } from "@stockcontrol/platform";

import { startWorker } from "./bootstrap";

void startWorker().catch((error: unknown) => {
  process.stderr.write(
    `${JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "fatal",
      service: "stockcontrol-worker",
      event: "worker.bootstrap.failed",
      error: describeBootstrapFailure(error),
    })}\n`,
  );
  process.exitCode = 1;
});

import { describeBootstrapFailure } from "@stockcontrol/platform";

import { startApi } from "./bootstrap";

void startApi().catch((error: unknown) => {
  process.stderr.write(
    `${JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "fatal",
      service: "stockcontrol-api",
      event: "api.bootstrap.failed",
      error: describeBootstrapFailure(error),
    })}\n`,
  );
  process.exitCode = 1;
});

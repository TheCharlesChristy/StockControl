export class DemoDataDisabledError extends Error {
  public constructor(reason: string) {
    super(reason);
    this.name = "DemoDataDisabledError";
  }
}

/*
 * The staging demo command is allowed in exactly two places: a Railway
 * environment called "staging", and a developer's own machine (no Railway
 * environment at all, not production). It is never allowed on production, and
 * it needs a variable set on the command line as well, so a stray run of the
 * file does nothing. The name check is on RAILWAY_ENVIRONMENT_NAME, not
 * NODE_ENV, because staging deliberately runs as NODE_ENV=production.
 */
export const assertDemoDataAllowed = (
  environment: Readonly<Record<string, string | undefined>>,
): void => {
  if (environment["ALLOW_STAGING_DEMO_DATA"]?.trim() !== "yes") {
    throw new DemoDataDisabledError(
      "Set ALLOW_STAGING_DEMO_DATA=yes on the command to confirm you mean to add demo data.",
    );
  }

  const railwayEnvironment = environment["RAILWAY_ENVIRONMENT_NAME"]?.trim().toLowerCase();

  if (railwayEnvironment === undefined || railwayEnvironment === "") {
    if (environment["NODE_ENV"]?.trim().toLowerCase() === "production") {
      throw new DemoDataDisabledError(
        "This is a production process outside Railway staging, so demo data is refused.",
      );
    }
    return;
  }

  if (railwayEnvironment !== "staging") {
    throw new DemoDataDisabledError(
      "Demo data can only be added to the staging environment, and this is not it.",
    );
  }
};

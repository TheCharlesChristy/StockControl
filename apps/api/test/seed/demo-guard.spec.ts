import { describe, expect, it } from "vitest";

import { assertDemoDataAllowed, DemoDataDisabledError } from "../../src/seed/demo-guard";

describe("the staging demo data guard", () => {
  it("refuses without the confirming variable", () => {
    expect(() => assertDemoDataAllowed({ RAILWAY_ENVIRONMENT_NAME: "staging" })).toThrow(
      DemoDataDisabledError,
    );
  });

  /*
   * The failure mode this exists for: the command is run over `railway ssh`
   * with the wrong -e, and quietly fills the real customer's production data.
   */
  it("never runs in the production environment, even when confirmed", () => {
    expect(() =>
      assertDemoDataAllowed({
        ALLOW_STAGING_DEMO_DATA: "yes",
        RAILWAY_ENVIRONMENT_NAME: "production",
      }),
    ).toThrow(DemoDataDisabledError);
  });

  it("runs in the staging environment when confirmed, whatever NODE_ENV says", () => {
    expect(() =>
      assertDemoDataAllowed({
        ALLOW_STAGING_DEMO_DATA: "yes",
        RAILWAY_ENVIRONMENT_NAME: "Staging",
        NODE_ENV: "production",
      }),
    ).not.toThrow();
  });

  it("refuses a production process that is not on Railway", () => {
    expect(() =>
      assertDemoDataAllowed({ ALLOW_STAGING_DEMO_DATA: "yes", NODE_ENV: "production" }),
    ).toThrow(DemoDataDisabledError);
  });

  it("runs on a developer machine when confirmed", () => {
    expect(() =>
      assertDemoDataAllowed({ ALLOW_STAGING_DEMO_DATA: "yes", NODE_ENV: "development" }),
    ).not.toThrow();
  });
});

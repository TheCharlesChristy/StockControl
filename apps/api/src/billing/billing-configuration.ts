export interface RailwayBillingConfiguration {
  /** An account or workspace token. Never logged, never sent to the browser. */
  readonly token: string;
  readonly projectId: string;
  /** Lets the page read the billing period, Railway's own total and spending limits. */
  readonly workspaceId: string | null;
}

export interface BillingConfiguration {
  /** Null until an Admin has set the token, which the page explains rather than hides. */
  readonly railway: RailwayBillingConfiguration | null;
  /** Which of the three settings are missing, so the page can name them. */
  readonly missingRailwaySettings: readonly string[];
  readonly aiMonthlyBudgetUsd: number | null;
}

function setting(environment: NodeJS.ProcessEnv, name: string): string | null {
  const value = environment[name]?.trim();
  return value === undefined || value === "" ? null : value;
}

/**
 * Billing is read-only, so a missing or mistyped setting must never stop the
 * API starting. It only changes what the page says. That is the opposite of
 * the public origin and database settings, where guessing a default in
 * production would be unsafe; here there is nothing to guess, only data to show.
 */
export function loadBillingConfiguration(
  environment: NodeJS.ProcessEnv = process.env,
): BillingConfiguration {
  const token = setting(environment, "RAILWAY_API_TOKEN");
  // Railway sets this itself on every service, so on Railway only the token is needed.
  const projectId = setting(environment, "RAILWAY_PROJECT_ID");
  const workspaceId = setting(environment, "RAILWAY_WORKSPACE_ID");

  const missing: string[] = [];
  if (token === null) {
    missing.push("RAILWAY_API_TOKEN");
  }
  if (projectId === null) {
    missing.push("RAILWAY_PROJECT_ID");
  }

  const budgetText = setting(environment, "AI_MONTHLY_BUDGET_USD");
  const budget = budgetText === null ? Number.NaN : Number(budgetText);

  return {
    railway: token === null || projectId === null ? null : { token, projectId, workspaceId },
    missingRailwaySettings: missing,
    aiMonthlyBudgetUsd: Number.isFinite(budget) && budget > 0 ? budget : null,
  };
}

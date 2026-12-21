import type { AuditAction } from "@stockcontrol/contracts";

export interface AuditDescription {
  readonly area: string;
  readonly action: AuditAction;
  readonly summary: string;
  readonly recordId: string | null;
}

/*
 * Areas that are not "something somebody changed". Sign-in has its own record,
 * AI and assistant calls have a usage ledger that says more than a route name
 * could, and alerts and the assistant's chat are the app talking to a person.
 */
const NOT_AUDITED_AREAS: ReadonlySet<string> = new Set([
  "auth",
  "ai",
  "assistant",
  "alerts",
  "mcp",
  "mcp-activity",
  "oauth",
  "system",
  "dashboard",
  "activity-log",
  /*
   * Counting how the app is used is the app watching itself, not somebody
   * changing something, and a line per batch would bury the real record.
   */
  "usage-statistics",
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Whether a route is an export: a copy of somebody's data leaving the app,
 * which is worth a line even though nothing changed.
 */
const isExport = (template: string): boolean => /personal-data|export|csv/i.test(template);

const verbFor = (method: string): { action: AuditAction; phrase: string } | null => {
  if (method === "POST") return { action: "Created", phrase: "Added a record" };
  if (method === "PATCH" || method === "PUT")
    return { action: "Changed", phrase: "Edited a record" };
  if (method === "DELETE") return { action: "Removed", phrase: "Removed a record" };
  return null;
};

/**
 * One plain sentence for a route that ran. Written from the route's shape and
 * which keys a request carried, never from their values, so a customer's name
 * or a typed note cannot leak into a record kept for a year.
 */
export function describeRoute(input: {
  readonly method: string;
  /** The route as registered, e.g. `/api/v1/jobs/:id/close`. */
  readonly template: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly bodyKeys: ReadonlyMap<string, unknown>;
}): AuditDescription | null {
  const segments = input.template
    .replace(/^\/api\/v\d+/, "")
    .split("/")
    .filter((segment) => segment.length > 0);
  const fixed = segments.filter((segment) => !segment.startsWith(":"));
  const area = fixed[0];

  if (area === undefined || NOT_AUDITED_AREAS.has(area)) return null;

  const detail = fixed.slice(1).join(" ").replaceAll("-", " ");
  const recordId =
    Object.values(input.params).find(
      (value): value is string => typeof value === "string" && UUID.test(value),
    ) ?? null;

  if (input.method === "GET") {
    return isExport(input.template)
      ? {
          area,
          action: "Exported",
          summary: area === "users" ? "Exported a person's data" : `Exported data from ${area}`,
          recordId,
        }
      : null;
  }

  if (area === "users") {
    if (input.method === "PATCH") {
      if (input.bodyKeys.has("role")) {
        return { area, action: "RoleChanged", summary: "Changed a role", recordId };
      }
      if (input.bodyKeys.has("isActive")) {
        return {
          area,
          action: "AccountChanged",
          summary:
            input.bodyKeys.get("isActive") === false
              ? "Turned off an account"
              : "Turned on an account",
          recordId,
        };
      }
      return { area, action: "Changed", summary: "Edited a user's details", recordId };
    }
    if (input.method === "POST" && detail === "password") {
      return { area, action: "AccountChanged", summary: "Reset a password", recordId };
    }
    if (input.method === "POST" && detail === "") {
      return { area, action: "Created", summary: "Added a user", recordId };
    }
    if (input.method === "DELETE" && detail === "") {
      return { area, action: "Removed", summary: "Deleted an account", recordId };
    }
  }

  const verb = verbFor(input.method);
  if (verb === null) return null;

  const label = area.replaceAll("-", " ");
  return {
    area,
    action: verb.action,
    summary: detail.length === 0 ? `${verb.phrase} in ${label}` : `${capitalise(label)}: ${detail}`,
    recordId,
  };
}

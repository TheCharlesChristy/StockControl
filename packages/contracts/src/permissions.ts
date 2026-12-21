import { userRoles, type UserRole } from "./auth";

/**
 * The whole permission model, from requirements section 5. A static map from
 * role to capability, resolved on the server for every read and write. There
 * are no per-user overrides and no capability catalogue to administer.
 */

export const capabilities = [
  "view",
  "issue",
  "reserve",
  "collect",
  "requestStock",
  "manageStock",
  "manageCatalogue",
  "manageJobs",
  "releaseReservation",
  "reviewStockRequests",
  "viewAllActivity",
  "manageUsers",
  "manageLocations",
  "viewBilling",
  "useAi",
  "managePurchasing",
  "viewReports",
  "viewActivityLog",
  "viewUsageStatistics",
] as const;

export type Capability = (typeof capabilities)[number];

const engineer: readonly Capability[] = ["view", "issue", "reserve", "collect", "requestStock"];

/**
 * `viewAllActivity` is what separates an Engineer's own record from an
 * operational one. Without it, every transaction list the server serves is
 * narrowed to the caller's own actions.
 */
/**
 * `useAi` is Office and Admin only because every AI button costs the business
 * money, and an Engineer in a van has no way to tell what a press costs.
 */
const office: readonly Capability[] = [
  ...engineer,
  "useAi",
  /*
   * Orders and reports carry prices and what the business spends, which an
   * Engineer is not shown anywhere else either.
   */
  "managePurchasing",
  "viewReports",
  "manageStock",
  "manageCatalogue",
  "manageJobs",
  "releaseReservation",
  "reviewStockRequests",
  "viewAllActivity",
];

/**
 * `viewBilling` is Admin-only because it exposes what the business pays its
 * hosting and AI providers, which is the owner's information, not the stockroom's.
 */
/**
 * `viewActivityLog` is Admin-only because it shows how each named colleague
 * signs in and what they change. That is staff monitoring, and the fewer
 * people who can do it the easier it is to defend. Office can see stock
 * movements, which is a different thing.
 */
const admin: readonly Capability[] = [
  ...office,
  "manageUsers",
  "manageLocations",
  "viewBilling",
  "viewActivityLog",
];

/**
 * `viewUsageStatistics` is held by the Maintainer alone, not by Admin. The
 * figures are about the product rather than the stockroom: they exist so the
 * person who looks after the app can see where it is hard to use. An Admin
 * runs the business and has no need of them.
 */
const maintainer: readonly Capability[] = [...admin, "viewUsageStatistics"];

export const ROLE_CAPABILITIES: Readonly<Record<UserRole, readonly Capability[]>> = Object.freeze({
  Engineer: Object.freeze(engineer),
  Office: Object.freeze(office),
  Admin: Object.freeze(admin),
  Maintainer: Object.freeze(maintainer),
});

export function roleHasCapability(role: UserRole, capability: Capability): boolean {
  return ROLE_CAPABILITIES[role].includes(capability);
}

export function capabilitiesForRole(role: UserRole): readonly Capability[] {
  return ROLE_CAPABILITIES[role];
}

/** Every role can see everything; they differ in what they may change. */
export function everyRoleCan(capability: Capability): boolean {
  return userRoles.every((role) => roleHasCapability(role, capability));
}

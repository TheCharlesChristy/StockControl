import { userRoles, type UserRole, type UserView } from "@stockcontrol/contracts";

/**
 * Which roles to offer in a role list. The server decides who may hand out
 * Maintainer (a Maintainer, or an Admin while nobody holds it yet); this only
 * keeps the choice out of sight for someone who would be refused, so the page
 * never invites a press that is certain to fail.
 */
export function offeredRoles(
  actor: UserRole,
  people: readonly UserView[],
  current?: UserRole,
): readonly UserRole[] {
  const maintainerHeld = people.some((person) => person.role === "Maintainer" && person.isActive);
  const mayGrant = actor === "Maintainer" || (actor === "Admin" && !maintainerHeld);

  return userRoles.filter((role) => role !== "Maintainer" || mayGrant || current === "Maintainer");
}

/** Only a Maintainer may change a Maintainer's account, so it is read-only for everyone else. */
export function mayChangeAccount(actor: UserRole, target: UserRole): boolean {
  return target !== "Maintainer" || actor === "Maintainer";
}

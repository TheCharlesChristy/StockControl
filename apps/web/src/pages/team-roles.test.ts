import type { UserView } from "@stockcontrol/contracts";
import { describe, expect, it } from "vitest";

import { mayChangeAccount, offeredRoles } from "./team-roles";

const person = (role: UserView["role"], isActive = true): UserView => ({
  id: role,
  username: role.toLowerCase(),
  email: null,
  displayName: role,
  role,
  isActive,
  createdAt: "2026-12-01T09:00:00.000Z",
  profilePhotoUrl: null,
});

describe("which roles a person is offered", () => {
  it("offers a Maintainer all four", () => {
    expect(offeredRoles("Maintainer", [person("Maintainer")])).toEqual([
      "Engineer",
      "Office",
      "Admin",
      "Maintainer",
    ]);
  });

  /* The server enforces this; the page only keeps a choice out of sight that would be refused. */
  it("keeps Maintainer from an Admin once somebody holds it", () => {
    expect(offeredRoles("Admin", [person("Admin"), person("Maintainer")])).toEqual([
      "Engineer",
      "Office",
      "Admin",
    ]);
  });

  it("offers it to an Admin while nobody holds it, or only an inactive person does", () => {
    expect(offeredRoles("Admin", [person("Admin")])).toContain("Maintainer");
    expect(offeredRoles("Admin", [person("Maintainer", false)])).toContain("Maintainer");
  });

  it("never offers it to Office or an Engineer, but still shows it as a Maintainer's own current role", () => {
    expect(offeredRoles("Office", [])).not.toContain("Maintainer");
    expect(offeredRoles("Engineer", [])).not.toContain("Maintainer");
    expect(offeredRoles("Admin", [person("Maintainer")], "Maintainer")).toContain("Maintainer");
  });
});

describe("who may change an account", () => {
  it("lets only a Maintainer change a Maintainer, and anybody change anyone else", () => {
    expect(mayChangeAccount("Maintainer", "Maintainer")).toBe(true);
    expect(mayChangeAccount("Admin", "Maintainer")).toBe(false);
    expect(mayChangeAccount("Admin", "Office")).toBe(true);
  });
});

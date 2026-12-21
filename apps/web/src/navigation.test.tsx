import { describe, expect, it } from "vitest";

import {
  canAccessRoute,
  gatedRoutes,
  placeRoute,
  sectionsForUser,
  type SectionId,
} from "./navigation";

type Role = "Engineer" | "Office" | "Admin" | "Maintainer";

const labels = (role: Role): readonly string[] =>
  sectionsForUser({ role }).map((section) => section.label);

const tabs = (role: Role, id: SectionId, features = { stockCapture: false }): readonly string[] =>
  (sectionsForUser({ role }, features).find((section) => section.id === id)?.visibleTabs ?? []).map(
    (tab) => tab.label,
  );

/*
 * The menu used to be fourteen entries for an Admin. These pin the grouping
 * that replaced it, so a new page has to be put in a section on purpose
 * instead of quietly becoming a fifteenth menu entry.
 */
describe("the sections each role gets", () => {
  it("gives an Admin six sections after Home, and nothing more", () => {
    expect(labels("Admin")).toEqual(["Home", "Stock", "Jobs", "Buying", "Reports", "Admin"]);
  });

  it("gives a Maintainer the same sections as an Admin", () => {
    expect(labels("Maintainer")).toEqual(labels("Admin"));
  });

  it("gives Office the same without Admin", () => {
    expect(labels("Office")).toEqual(["Home", "Stock", "Jobs", "Buying", "Reports"]);
  });

  it("gives an Engineer four, with the van as its own place", () => {
    expect(labels("Engineer")).toEqual(["Home", "Stock", "Jobs", "My van"]);
  });
});

describe("the tabs inside a section", () => {
  it("shows Office the whole of Stock and an Engineer only the search and the map", () => {
    expect(tabs("Office", "stock")).toEqual(["Items", "Map", "Vans", "Counts"]);
    expect(tabs("Engineer", "stock")).toEqual(["Find", "Map"]);
  });

  it("keeps Requests for Office and Admin", () => {
    expect(tabs("Engineer", "jobs")).toEqual(["Jobs"]);
    expect(tabs("Office", "jobs")).toEqual(["Jobs", "Stock requests"]);
  });

  // /vans is Vans for Office and My van for an Engineer; the role decides.
  it("puts the same address in a different section for a different role", () => {
    expect(placeRoute({ role: "Office" }, "/vans").section?.id).toBe("stock");
    expect(placeRoute({ role: "Engineer" }, "/vans").section?.id).toBe("van");
  });

  it("offers the ChatGPT tab only where ChatGPT access is on, and never to an Engineer", () => {
    expect(tabs("Office", "reports")).toEqual(["Reports", "History"]);
    expect(tabs("Office", "reports", { stockCapture: false, mcpActivity: true } as never)).toEqual([
      "Reports",
      "History",
      "ChatGPT",
    ]);
  });

  it("keeps the logs and Costs for Admin", () => {
    expect(tabs("Admin", "admin")).toEqual([
      "Team",
      "Sign-ins and alerts",
      "Who did what",
      "Team use",
      "Costs",
    ]);
    expect(tabs("Office", "admin")).toEqual([]);
  });

  /*
   * Usage statistics are about the product, not the stockroom, so the one extra
   * tab a Maintainer has is the one an Admin must not see.
   */
  it("gives a Maintainer every Admin tab and Usage statistics, and an Admin only the former", () => {
    expect(tabs("Maintainer", "admin")).toEqual([...tabs("Admin", "admin"), "Usage statistics"]);
    expect(tabs("Admin", "admin")).not.toContain("Usage statistics");
  });
});

describe("where a page sits", () => {
  it("shows the tab strip only on a tab itself, not on a record opened from it", () => {
    expect(placeRoute({ role: "Admin" }, "/inventory").tab?.label).toBe("Items");

    const item = placeRoute({ role: "Admin" }, "/inventory/abc");
    expect(item.section?.id).toBe("stock");
    expect(item.tab).toBeUndefined();
  });

  // /activity is a prefix of every log page; the longest match must win.
  it("puts the Admin logs under Admin and the movements under Reports", () => {
    expect(placeRoute({ role: "Admin" }, "/activity/security").section?.id).toBe("admin");
    expect(placeRoute({ role: "Admin" }, "/activity").section?.id).toBe("reports");
  });

  it("gives an Engineer's own activity no section, so it is named in the header instead", () => {
    expect(placeRoute({ role: "Engineer" }, "/activity").section).toBeUndefined();
  });

  it("files Goods in under Stock only where the flag is on", () => {
    expect(
      placeRoute({ role: "Office" }, "/stock-capture", { stockCapture: true }).section?.id,
    ).toBe("stock");
    expect(placeRoute({ role: "Office" }, "/stock-capture").section).toBeUndefined();
  });
});

describe("who may open an address", () => {
  const route = (path: string): (typeof gatedRoutes)[number] => {
    const found = gatedRoutes.find((candidate) => candidate.path === path);
    if (found === undefined) throw new Error(`no route ${path}`);
    return found;
  };

  it("keeps Admin pages from Office and Engineers", () => {
    for (const path of ["/team", "/billing", "/activity/audit"]) {
      expect(canAccessRoute({ role: "Admin" }, route(path))).toBe(true);
      expect(canAccessRoute({ role: "Office" }, route(path))).toBe(false);
      expect(canAccessRoute({ role: "Engineer" }, route(path))).toBe(false);
    }
  });

  it("lets a Maintainer open every Admin page", () => {
    for (const path of ["/team", "/billing", "/activity/audit"]) {
      expect(canAccessRoute({ role: "Maintainer" }, route(path))).toBe(true);
    }
  });

  it("keeps the Usage statistics for the Maintainer alone", () => {
    const page = route("/activity/usage-statistics");

    expect(canAccessRoute({ role: "Maintainer" }, page)).toBe(true);
    expect(canAccessRoute({ role: "Admin" }, page)).toBe(false);
    expect(canAccessRoute({ role: "Office" }, page)).toBe(false);
  });

  it("keeps the Assistant from an Engineer", () => {
    expect(canAccessRoute({ role: "Office" }, route("/assistant"))).toBe(true);
    expect(canAccessRoute({ role: "Engineer" }, route("/assistant"))).toBe(false);
  });
});

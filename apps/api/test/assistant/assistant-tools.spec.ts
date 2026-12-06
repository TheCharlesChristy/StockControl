import { describe, expect, it } from "vitest";

import { toolsForRole } from "../../src/assistant/assistant-tools";

const namesFor = (role: "Admin" | "Engineer" | "Office", stockCapture: boolean): string[] =>
  toolsForRole(role, stockCapture).map((tool) => tool.name);

describe("the assistant's tool list", () => {
  /*
   * The queue only exists when assisted stock capture is switched on. Offering
   * the tool anyway would have the assistant answer "nothing is waiting" about
   * a feature the installation does not have.
   */
  it("offers the review queue lookup only where stock capture is on", () => {
    expect(namesFor("Office", true)).toContain("review_queue");
    expect(namesFor("Admin", true)).toContain("review_queue");
    expect(namesFor("Office", false)).not.toContain("review_queue");
  });

  it.each(["list_receipt_reviews", "suggest_receipt_details"])(
    "offers %s only to stock managers with capture enabled",
    (name) => {
      expect(namesFor("Office", true)).toContain(name);
      expect(namesFor("Engineer", true)).not.toContain(name);
      expect(namesFor("Office", false)).not.toContain(name);
    },
  );

  it("keeps the review queue from a role that cannot manage stock", () => {
    expect(namesFor("Engineer", true)).not.toContain("review_queue");
  });

  it("leaves every other tool alone when stock capture is off", () => {
    expect(namesFor("Office", false)).toEqual(
      expect.arrayContaining(["stock_overview", "search_items", "receive_stock"]),
    );
  });
});

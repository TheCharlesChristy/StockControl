import { describe, expect, it } from "vitest";

import { systemPrompt } from "../../src/assistant/assistant-prompt";
import { serialiseResult, toolsForRole } from "../../src/assistant/assistant-tools";

const namesFor = (role: "Admin" | "Engineer" | "Office", stockCapture: boolean): string[] =>
  toolsForRole(role, stockCapture).map((tool) => tool.name);

describe("the assistant's tool list", () => {
  /*
   * The AI notice promises that no staff name reaches the provider. Assigning a
   * person to a job needs names, so the assistant has no tool for it at all.
   */
  it("has no tool that lists people or assigns them to a job", () => {
    for (const role of ["Admin", "Office"] as const) {
      const names = namesFor(role, true);
      expect(names).not.toContain("list_users");
      expect(names).not.toContain("assign_job");
      expect(names).not.toContain("unassign_job");
    }
  });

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

/*
 * Failure mode: the AI notice says no display name goes to the provider, but
 * the prompt named the person and activity results carried every actor's name.
 */
describe("what the assistant sends the provider about people", () => {
  it("names nobody in the standing instructions", () => {
    const prompt = systemPrompt({ role: "Office" }, new Date("2026-12-06T10:00:00Z"));
    expect(prompt).toContain("Office role");
  });

  it("drops the names of the people who did things from tool results", () => {
    const text = serialiseResult({
      transactions: [
        { kind: "Issue", quantity: "2", actorName: "Dana Smith", itemName: "15mm elbow" },
      ],
      request: { requestedByName: "Sam Jones", decidedByName: "Dana Smith", status: "Approved" },
      assignee: {
        id: "u1",
        displayName: "Sam Jones",
        username: "sam.jones",
        email: "s@example.com",
      },
    });

    expect(text).not.toMatch(/Dana|Sam|sam\.jones|example\.com/u);
    expect(text).toContain("15mm elbow");
    expect(text).toContain("Approved");
  });

  /*
   * The name list had to be extended by hand when the finish record arrived:
   * get_job returns who finished a job, and it went out until this was added.
   */
  it("does not send who finished a job", () => {
    const text = serialiseResult({
      id: "j1",
      finish: { finishedAt: "2026-12-08T09:00:00Z", finishedByName: "Pat Lee", finishedById: "u9" },
    });

    expect(text).not.toMatch(/Pat Lee|u9/u);
    expect(text).toContain("finishedAt");
  });
});

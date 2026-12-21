import { describe, expect, it } from "vitest";

import { parseUsageBatch } from "../../src/usage-statistics/usage-event-parsing";

const visit = "abcdefgh12345678";

describe("reading a batch of usage events", () => {
  it.each([
    ["nothing", null],
    ["a list", []],
    ["no visit code", { events: [] }],
    ["a visit code with a name in it", { visit: "Dana Admin 123", events: [] }],
    ["too short a visit code", { visit: "abc", events: [] }],
    ["events that are not a list", { visit, events: "view" }],
    ["more events than a batch holds", { visit, events: Array.from({ length: 51 }, () => ({})) }],
  ])("refuses %s", (_name, body) => {
    expect(parseUsageBatch(body)).toBeNull();
  });

  it("keeps each kind with only the fields that belong to it", () => {
    const parsed = parseUsageBatch({
      visit,
      events: [
        { kind: "view", screen: "/jobs", control: "job.finish", task: "finish-job" },
        { kind: "tap", screen: "/jobs/:jobId", control: "job.finish", durationMs: 5 },
        { kind: "repeat_tap", screen: "/jobs/:jobId", control: "job.finish" },
        { kind: "search_found", screen: "/stock", search: "find.search" },
        { kind: "search_empty", screen: "/stock", search: "find.search" },
        { kind: "task_start", screen: "/jobs/:jobId", task: "take-to-site" },
        { kind: "task_abandon", screen: "/jobs/:jobId", task: "take-to-site" },
        { kind: "task_done", screen: "/jobs/:jobId", task: "take-to-site", durationMs: 1234.6 },
        { kind: "error", screen: "/jobs/:jobId", errorKind: "conflict", extra: "x" },
      ],
    });

    expect(parsed?.events).toEqual([
      { kind: "view", screen: "/jobs" },
      { kind: "tap", screen: "/jobs/:jobId", control: "job.finish" },
      { kind: "repeat_tap", screen: "/jobs/:jobId", control: "job.finish" },
      { kind: "search_found", screen: "/stock", search: "find.search" },
      { kind: "search_empty", screen: "/stock", search: "find.search" },
      { kind: "task_start", screen: "/jobs/:jobId", task: "take-to-site" },
      { kind: "task_abandon", screen: "/jobs/:jobId", task: "take-to-site" },
      { kind: "task_done", screen: "/jobs/:jobId", task: "take-to-site", durationMs: 1235 },
      { kind: "error", screen: "/jobs/:jobId", errorKind: "conflict" },
    ]);
  });

  it.each([
    ["an address with a real id in it", { kind: "view", screen: "/jobs/8f14e45f-ceea" }],
    ["a screen that is not on the list", { kind: "view", screen: "/secret" }],
    ["a screen named after something inherited", { kind: "view", screen: "constructor" }],
    ["a kind that does not exist", { kind: "keypress", screen: "/jobs" }],
    ["a tap on a button that is not listed", { kind: "tap", screen: "/jobs", control: "x.y" }],
    ["a tap with no button", { kind: "tap", screen: "/jobs" }],
    ["a search box that is not listed", { kind: "search_empty", screen: "/jobs", search: "z" }],
    ["a task that is not listed", { kind: "task_start", screen: "/jobs", task: "z" }],
    ["a finished task with no time", { kind: "task_done", screen: "/jobs", task: "take-to-site" }],
    [
      "a finished task with a negative time",
      { kind: "task_done", screen: "/jobs", task: "take-to-site", durationMs: -4 },
    ],
    ["an error of a kind that is not listed", { kind: "error", screen: "/jobs", errorKind: "z" }],
    ["something that is not an object", "view"],
  ])("drops %s and keeps the rest", (_name, bad) => {
    const parsed = parseUsageBatch({ visit, events: [bad, { kind: "view", screen: "/jobs" }] });

    expect(parsed?.events).toEqual([{ kind: "view", screen: "/jobs" }]);
  });

  it("stops a huge time from becoming a record of somebody leaving a tab open", () => {
    const parsed = parseUsageBatch({
      visit,
      events: [{ kind: "task_done", screen: "/jobs", task: "take-to-site", durationMs: 9e12 }],
    });

    expect(parsed?.events[0]).toMatchObject({ durationMs: 86_400_000 });
  });
});

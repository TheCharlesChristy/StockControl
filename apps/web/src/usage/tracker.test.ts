import type { UsageEventBatch } from "@stockcontrol/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { controlOf, errorKindForStatus, screenForPath, UsageTracker } from "./tracker";

let clock = 1_000_000;
const sent: { batch: UsageEventBatch; leaving: boolean }[] = [];

const tracker = (): UsageTracker => {
  const counter = new UsageTracker(() => clock);
  counter.configure((batch, leaving) => {
    sent.push({ batch, leaving });
    return Promise.resolve();
  }, true);
  counter.viewed("/jobs/:jobId");
  return counter;
};

beforeEach(() => {
  clock = 1_000_000;
  sent.length = 0;
  vi.useFakeTimers();
});

afterEach(() => vi.useRealTimers());

describe("the usage counter", () => {
  it("does nothing until it has been switched on", () => {
    const counter = new UsageTracker();
    counter.viewed("/jobs");
    counter.tapped("job.finish");
    counter.flush();

    expect(counter.isActive).toBe(false);
    expect(sent).toEqual([]);
  });

  it("sends what it has counted after a quiet moment, under a random visit code", () => {
    const counter = tracker();
    counter.tapped("job.finish");
    vi.advanceTimersByTime(15_000);

    expect(sent).toHaveLength(1);
    expect(sent[0]?.batch.events).toEqual([
      { kind: "view", screen: "/jobs/:jobId" },
      { kind: "tap", screen: "/jobs/:jobId", control: "job.finish" },
    ]);
    expect(sent[0]?.batch.visit).toMatch(/^[a-z0-9]{16}$/u);
    expect(JSON.stringify(sent)).not.toMatch(/user|name|@/iu);
  });

  it("sends at once when a batch fills up, and in pieces no bigger than the server takes", () => {
    const counter = tracker();
    for (let index = 0; index < 60; index += 1) counter.viewed("/jobs");

    expect(sent.map((entry) => entry.batch.events.length)).toEqual([20, 20, 20]);
    expect(sent.every((entry) => entry.batch.events.length <= 50)).toBe(true);
  });

  it("flushes what is left as the page closes, asking the browser to let it finish", () => {
    const counter = tracker();
    counter.flush(true);

    expect(sent[0]?.leaving).toBe(true);
    counter.flush(true);
    expect(sent).toHaveLength(1);
  });

  it("takes a fresh visit code each time it is switched on, so one person's visit never joins another's", () => {
    const counter = tracker();
    counter.flush();
    counter.configure(null, false);
    counter.configure((batch) => {
      sent.push({ batch, leaving: false });
      return Promise.resolve();
    }, true);
    counter.viewed("/jobs");
    counter.flush();

    expect(sent[0]?.batch.visit).not.toBe(sent[1]?.batch.visit);
  });

  /*
   * An objection takes effect now. Anything counted but not yet sent when
   * somebody switches counting off must be thrown away, not sent a moment later.
   */
  it("throws away what is waiting when it is switched off", () => {
    const counter = tracker();
    counter.tapped("job.finish");
    counter.configure(null, false);
    vi.advanceTimersByTime(60_000);
    counter.flush();

    expect(sent).toEqual([]);
    expect(counter.isActive).toBe(false);
  });

  it("drops a batch that could not be sent rather than piling it up behind the next", async () => {
    const failing = new UsageTracker(() => clock);
    failing.configure(() => Promise.reject(new Error("offline")), true);
    failing.viewed("/jobs");

    expect(() => failing.flush()).not.toThrow();
    await Promise.resolve();
  });

  it("notes a button pressed three times in two seconds as being asked again", () => {
    const counter = tracker();
    for (let press = 0; press < 3; press += 1) {
      counter.tapped("items.add-stock");
      clock += 400;
    }
    counter.flush();

    const kinds = sent[0]?.batch.events.map((event) => event.kind);
    expect(kinds).toEqual(["view", "tap", "tap", "tap", "repeat_tap"]);
  });

  it("does not call slow presses a repeat", () => {
    const counter = tracker();
    for (let press = 0; press < 3; press += 1) {
      counter.tapped("items.add-stock");
      clock += 3_000;
    }
    counter.flush();

    expect(sent[0]?.batch.events.some((event) => event.kind === "repeat_tap")).toBe(false);
  });

  it("counts only whether a search found anything", () => {
    const counter = tracker();
    counter.searched("find.search", false);
    counter.searched("find.search", true);
    counter.failed("conflict");
    counter.flush();

    expect(sent[0]?.batch.events.slice(1)).toEqual([
      { kind: "search_empty", screen: "/jobs/:jobId", search: "find.search" },
      { kind: "search_found", screen: "/jobs/:jobId", search: "find.search" },
      { kind: "error", screen: "/jobs/:jobId", errorKind: "conflict" },
    ]);
  });

  it("ignores taps, searches and errors before any screen has been seen", () => {
    const counter = new UsageTracker(() => clock);
    counter.configure(() => Promise.resolve(), true);
    counter.tapped("job.finish");
    counter.searched("find.search", true);
    counter.failed("server");
    const task = counter.startTask("take-to-site");
    task.done();
    counter.flush();

    expect(sent).toEqual([]);
  });

  describe("a task", () => {
    it("is timed from when it starts to when it is done, and only once", () => {
      const counter = tracker();
      const task = counter.startTask("take-to-site");
      clock += 41_000;
      task.done();
      task.done();
      task.abandon();
      counter.flush();

      expect(sent[0]?.batch.events.slice(1)).toEqual([
        { kind: "task_start", screen: "/jobs/:jobId", task: "take-to-site" },
        { kind: "task_done", screen: "/jobs/:jobId", task: "take-to-site", durationMs: 41_000 },
      ]);
    });

    it("is counted as left when it is abandoned before it finishes", () => {
      const counter = tracker();
      const task = counter.startTask("finish-job");
      clock += 5_000;
      task.abandon();
      task.abandon();
      counter.flush();

      expect(sent[0]?.batch.events.map((event) => event.kind)).toEqual([
        "view",
        "task_start",
        "task_abandon",
      ]);
    });

    /*
     * A dialog that opens and closes in the same breath is a stray press, or a
     * development double-mount. Counting it as somebody giving up would make
     * every task look worse than it is.
     */
    it("is not counted at all when it was gone in a fraction of a second", () => {
      const counter = tracker();
      const task = counter.startTask("bring-back");
      clock += 100;
      task.abandon();
      counter.flush();

      expect(sent[0]?.batch.events.map((event) => event.kind)).toEqual(["view"]);
    });

    it("does nothing while counting is off", () => {
      const counter = new UsageTracker(() => clock);
      const task = counter.startTask("bring-back");
      task.done();
      task.abandon();

      expect(counter.isActive).toBe(false);
    });
  });
});

describe("working out the screen from the address", () => {
  it.each([
    ["/dashboard", "/dashboard"],
    ["/jobs", "/jobs"],
    ["/jobs/8f14e45f-ceea-467f-a8a3-1f2b3c4d5e6f", "/jobs/:jobId"],
    ["/inventory/import", "/inventory/import"],
    ["/inventory/3a4b", "/inventory/:itemId"],
    ["/purchasing/orders/12", "/purchasing/orders/:orderId"],
    ["/jobs/", "/jobs"],
  ])("reads %s as %s", (path, screen) => {
    expect(screenForPath(path)).toBe(screen);
  });

  it("reads anywhere unknown as nowhere, so nothing is counted for it", () => {
    expect(screenForPath("/secret/page")).toBeNull();
    expect(screenForPath("/jobs/1/2/3")).toBeNull();
  });
});

describe("reading a button from where it was pressed", () => {
  it("finds the nearest tagged ancestor on the list", () => {
    document.body.innerHTML = '<button data-track="job.finish"><span id="x">I</span></button>';

    expect(controlOf(document.getElementById("x"))).toBe("job.finish");
  });

  it("ignores a tag that is not on the list, an untagged element and a non-element", () => {
    document.body.innerHTML =
      '<button data-track="job.nonsense"><span id="a">A</span></button><p id="b">B</p>';

    expect(controlOf(document.getElementById("a"))).toBeNull();
    expect(controlOf(document.getElementById("b"))).toBeNull();
    expect(controlOf(null)).toBeNull();
    expect(controlOf(window)).toBeNull();
  });
});

describe("the kind of failure a status stands for", () => {
  it.each([
    [404, "not-found"],
    [409, "conflict"],
    [401, "permission"],
    [403, "permission"],
    [500, "server"],
    [503, "server"],
    [422, "refused"],
    [400, "refused"],
  ])("reads %i as %s", (status, kind) => {
    expect(errorKindForStatus(status)).toBe(kind);
  });
});

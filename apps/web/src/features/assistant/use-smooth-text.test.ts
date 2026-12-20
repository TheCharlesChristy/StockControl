import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSmoothText, withoutUnfinishedTableRow } from "./use-smooth-text";

describe("revealing a reply at a steady pace", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // The provider sends text in lumps; showing each lump as it lands read as
  // stutter. The text must still all arrive, and never be held back once done.
  it("catches up to the text that has arrived, without ever showing more than it", () => {
    const { result, rerender } = renderHook(
      ({ text, streaming }) => useSmoothText(text, streaming),
      { initialProps: { text: "", streaming: true } },
    );
    rerender({ text: "There are forty elbows in the main store.", streaming: true });

    act(() => {
      vi.advanceTimersByTime(32);
    });
    expect(result.current.length).toBeGreaterThan(0);
    expect(result.current.length).toBeLessThan("There are forty elbows in the main store.".length);

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current).toBe("There are forty elbows in the main store.");
  });

  it("shows a finished or saved reply whole, at once", () => {
    const { result } = renderHook(() => useSmoothText("An old answer.", false));
    expect(result.current).toBe("An old answer.");
  });

  it("shows everything the moment the reply stops streaming", () => {
    const { result, rerender } = renderHook(
      ({ streaming }) => useSmoothText("A long answer that was still being revealed.", streaming),
      { initialProps: { streaming: true } },
    );
    rerender({ streaming: false });
    expect(result.current).toBe("A long answer that was still being revealed.");
  });
});

describe("a table that is still arriving", () => {
  // Half a row showed as stray bars and a cut-off word while the answer streamed.
  it("holds back a row that is not finished, and nothing else", () => {
    expect(withoutUnfinishedTableRow("Stock:\n\n| Item | Ref |\n| --- | --- |\n| Elbow | IT")).toBe(
      "Stock:\n\n| Item | Ref |\n| --- | --- |\n",
    );
    expect(withoutUnfinishedTableRow("| Item | Ref |")).toBe("| Item | Ref |");
    expect(withoutUnfinishedTableRow("Just a sentence | with a bar")).toBe(
      "Just a sentence | with a bar",
    );
  });
});

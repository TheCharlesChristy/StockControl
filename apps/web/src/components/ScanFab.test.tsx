import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ScanFab } from "./ScanFab";

function scrollTo(y: number): void {
  Object.defineProperty(window, "scrollY", { value: y, configurable: true });
  act(() => {
    window.dispatchEvent(new Event("scroll"));
  });
}

describe("the scan button", () => {
  it("slides out of the way while reading down a page and returns on the way back up", () => {
    scrollTo(0);
    render(<ScanFab onOpen={() => undefined} />);
    const button = screen.getByRole("button", { name: "Scan an item" });

    expect(button).not.toHaveStyle({ opacity: "0" });

    scrollTo(300);
    expect(button).toHaveStyle({ opacity: "0" });

    scrollTo(240);
    expect(button).not.toHaveStyle({ opacity: "0" });
  });

  // Momentum scrolling and a resizing address bar report tiny changes; reacting
  // to them made the button flicker.
  it("ignores small movements", () => {
    scrollTo(0);
    render(<ScanFab onOpen={() => undefined} />);

    scrollTo(5);
    expect(screen.getByRole("button", { name: "Scan an item" })).not.toHaveStyle({ opacity: "0" });
  });
});

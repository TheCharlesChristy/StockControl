import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StoreLabels } from "./ShelfLabel";

const store = (code: string): Parameters<typeof StoreLabels>[0]["stores"] => [
  { locationId: code, code, name: `${code} store`, quantity: "4.000" },
];

describe("where a part is, on a row", () => {
  it("names the first store and counts the rest, saying which they are", () => {
    render(
      <StoreLabels
        stores={[...(store("A1") ?? []), ...(store("B2") ?? []), ...(store("C3") ?? [])]}
      />,
    );

    expect(screen.getByText("A1")).toBeInTheDocument();
    expect(screen.getByText("+2")).toHaveAttribute("title", "B2, C3");
  });

  it("does not count what it already shows", () => {
    render(<StoreLabels stores={store("A1")} />);

    expect(screen.queryByText(/^\+/u)).toBeNull();
  });

  /* A phone can open a page it saved before the stores were sent. */
  it("says nothing when no store holds any, or the page was saved without them", () => {
    const { container, rerender } = render(<StoreLabels stores={[]} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<StoreLabels stores={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});

import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { Markdown } from "./Markdown";

describe("the chat's Markdown", () => {
  it("shows a table, a list and bold text", () => {
    render(
      <Markdown
        text={
          "Stock:\n\n| Item | Qty |\n| --- | --- |\n| Elbow | 40 |\n\n- **Main store**: 40\n- Van: 6\n\n1. First\n2. Second"
        }
      />,
    );

    expect(screen.getByRole("columnheader", { name: "Qty" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Elbow" })).toBeInTheDocument();
    expect(screen.getAllByRole("list")).toHaveLength(2);
    expect(screen.getByText("Main store").tagName).toBe("STRONG");
  });

  // The model writes this text and item names inside it come from the database,
  // so neither may become markup or a link.
  it("never turns what it is given into markup or links", () => {
    const { container } = render(
      <Markdown
        text={'<img src=x onerror="alert(1)"> [click](https://evil.example) <script>x</script>'}
      />,
    );

    expect(container.querySelector("img, script, a")).toBeNull();
    expect(container.textContent).toContain("<script>x</script>");
  });

  /*
   * The assistant may point at the review queue and nowhere else: a link
   * syntax that took any address would let words from a photographed note send
   * somebody off the site.
   */
  it("links to the review queue, and only that, as a move inside the app", () => {
    const { container } = render(
      <MemoryRouter>
        <Markdown
          text={
            "Two are waiting: [the review queue](/stock-capture). [Not this](/team) [or this](/stock-capture/../team)"
          }
        />
      </MemoryRouter>,
    );

    const links = container.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(screen.getByRole("link", { name: "the review queue" })).toHaveAttribute(
      "href",
      "/stock-capture",
    );
    expect(container.textContent).toContain("[Not this](/team)");
  });

  it("shows anything it does not recognise as plain text", () => {
    render(<Markdown text={"# Heading\n\nJust words with `code`."} />);

    expect(screen.getByText("Heading")).toBeInTheDocument();
    expect(screen.getByText("code").tagName).toBe("CODE");
  });
});

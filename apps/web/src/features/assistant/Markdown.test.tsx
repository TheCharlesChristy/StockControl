import { render, screen } from "@testing-library/react";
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

  it("shows anything it does not recognise as plain text", () => {
    render(<Markdown text={"# Heading\n\nJust words with `code`."} />);

    expect(screen.getByText("Heading")).toBeInTheDocument();
    expect(screen.getByText("code").tagName).toBe("CODE");
  });
});

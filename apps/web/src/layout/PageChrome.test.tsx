import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { StockControlProviders } from "../app/App";
import { AppRoutes } from "../app/AppRoutes";
import { createStubAuthClient, type StubAuthOptions } from "../test/auth";
import { createFakeApiClient, testItemDetail } from "../test/fake-api";
import { setDesktopViewport, setPhoneViewport } from "../test/setup";

function renderAt(route: string, auth: StubAuthOptions): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient(auth)}
      apiClient={createFakeApiClient()}
    >
      <MemoryRouter initialEntries={[route]}>
        <AppRoutes />
      </MemoryRouter>
    </StockControlProviders>,
  );
}

describe("the one search box", () => {
  /*
   * There used to be two boxes on a list page, one in the top bar and one in the
   * page, and people typed into the wrong one.
   */
  it("searches the list on a list page, from the top bar", async () => {
    setDesktopViewport(true);
    renderAt("/inventory", { role: "Office" });

    const box = await screen.findByRole("searchbox", { name: "Search inventory" });

    expect(within(screen.getByRole("banner")).getByRole("searchbox")).toBe(box);
    expect(screen.queryByRole("button", { name: "Find a part, job or place" })).toBeNull();
  });

  it("goes back to finding anything when the page is not a list", async () => {
    setDesktopViewport(true);
    renderAt("/dashboard", { role: "Office" });

    expect(await screen.findByRole("button", { name: "Find a part, job or place" })).toBeVisible();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("takes the cursor when / is pressed, and empties with one press", async () => {
    setDesktopViewport(true);
    const user = userEvent.setup();
    renderAt("/inventory", { role: "Office" });
    const box = await screen.findByRole("searchbox", { name: "Search inventory" });

    fireEvent.keyDown(document.body, { key: "/" });
    expect(box).toHaveFocus();

    /* A slash typed into the box is part of the search, not the shortcut again. */
    await user.type(box, "3/4 elbow");
    expect(box).toHaveValue("3/4 elbow");

    await user.click(screen.getByRole("button", { name: "Clear the search box" }));
    expect(box).toHaveValue("");
  });

  it("leaves / alone when it is part of a browser shortcut", async () => {
    setDesktopViewport(true);
    renderAt("/inventory", { role: "Office" });
    const box = await screen.findByRole("searchbox", { name: "Search inventory" });
    box.blur();

    fireEvent.keyDown(document.body, { key: "/", ctrlKey: true });

    expect(box).not.toHaveFocus();
  });

  it("sits at the top of the list on a phone", async () => {
    setPhoneViewport();
    renderAt("/inventory", { role: "Office" });

    const box = await screen.findByRole("searchbox", { name: "Search inventory" });

    expect(within(screen.getByRole("main")).getByRole("searchbox")).toBe(box);
  });
});

describe("the page's own frame", () => {
  it("names the section once, and says where back goes", async () => {
    setDesktopViewport(true);
    renderAt(`/inventory/${testItemDetail.id}`, { role: "Office" });

    expect(await screen.findByRole("link", { name: "Back to Stock" })).toHaveAttribute(
      "href",
      "/inventory",
    );
    await waitFor(() => {
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    });
  });

  /* One thumb, one button: it must not scroll away under a long list of places. */
  it("keeps the main button above the bottom bar on a phone", async () => {
    setPhoneViewport();
    renderAt(`/inventory/${testItemDetail.id}`, { role: "Office" });

    const button = await screen.findByRole("button", { name: "Add stock" });

    expect(button.parentElement).toHaveStyle({ position: "fixed" });
  });
});

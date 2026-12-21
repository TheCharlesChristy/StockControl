import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { StockControlProviders } from "../app/App";
import { AppRoutes } from "../app/AppRoutes";
import { createStubAuthClient, type StubAuthOptions } from "../test/auth";
import { createFakeApiClient, engineerDashboard } from "../test/fake-api";
import { setDesktopViewport } from "../test/setup";

function renderAt(
  route: string,
  auth: StubAuthOptions,
  responses: Readonly<Record<string, unknown>> = {},
): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient(auth)}
      apiClient={createFakeApiClient(responses)}
    >
      <MemoryRouter initialEntries={[route]}>
        <AppRoutes />
      </MemoryRouter>
    </StockControlProviders>,
  );
}

describe("the tabs along the top of a section", () => {
  it("shows Office the four pages of Stock, with Add stock beside them", async () => {
    setDesktopViewport(true);
    renderAt("/inventory", { role: "Office", features: { stockCapture: true } });

    const tabs = await screen.findByRole("tablist", { name: "Stock pages" });
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Parts", "Map", "Vans", "Counts"]);
    expect(within(tabs).getByRole("tab", { name: "Parts" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("link", { name: /^add stock/iu })).toHaveAttribute(
      "href",
      "/stock-capture",
    );
  });

  // Add stock opens the Goods in flow, which only exists where capture is on.
  it("leaves Add stock out where stock capture is switched off", async () => {
    setDesktopViewport(true);
    renderAt("/inventory", { role: "Office", features: { stockCapture: false } });

    await screen.findByRole("tablist", { name: "Stock pages" });
    expect(screen.queryByRole("link", { name: /^add stock/iu })).not.toBeInTheDocument();
  });

  it("does not draw the strip over a page opened from a tab", async () => {
    setDesktopViewport(true);
    renderAt("/inventory/import", { role: "Office" });

    expect(await screen.findByRole("heading", { name: "Import your parts list" })).toBeVisible();
    expect(screen.queryByRole("tablist", { name: "Stock pages" })).not.toBeInTheDocument();
  });

  /*
   * History and ChatGPT share one layout, and each keeps its own filters. Going
   * across to ChatGPT must not wipe the filters of the list the person left.
   */
  it("puts back the filters a log had when the person returns to its tab", async () => {
    setDesktopViewport(true);
    const user = userEvent.setup();
    renderAt("/activity?itemId=ITM-0001", {
      role: "Office",
      features: { stockCapture: false, mcpActivity: true },
    });

    await user.click(await screen.findByRole("tab", { name: "ChatGPT" }));
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "ChatGPT" })).toHaveAttribute("aria-selected", "true");
    });

    expect(screen.getByRole("tab", { name: "History" })).toHaveAttribute(
      "href",
      "/activity?itemId=ITM-0001",
    );
  });

  it("counts the requests waiting for a decision on the Jobs section", async () => {
    setDesktopViewport(true);
    renderAt(
      "/jobs",
      { role: "Office" },
      { "/stock-requests": { rows: [], total: 3, limit: 1, offset: 0 } },
    );

    const tabs = await screen.findByRole("tablist", { name: "Jobs pages" });
    expect(
      await within(tabs).findByRole("tab", { name: /Stock requests, 3 waiting/u }),
    ).toBeVisible();
    expect(
      await screen.findByRole("link", { name: /^Jobs.*3 waiting for a decision/u }),
    ).toBeVisible();
  });
});

describe("an Engineer's Stock", () => {
  it("is a search box and the map, and no longer sits on Home", async () => {
    setDesktopViewport(true);
    renderAt("/stock", { role: "Engineer" });

    expect(await screen.findByRole("heading", { name: "Stock" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Find" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Map" })).toBeVisible();
    expect(screen.queryByRole("tab", { name: "Parts" })).not.toBeInTheDocument();
  });

  it("leaves Home to their jobs and what is committed to them", async () => {
    setDesktopViewport(true);
    renderAt("/dashboard", { role: "Engineer" }, { "/dashboard": engineerDashboard });

    expect(await screen.findByRole("heading", { name: "Your jobs" })).toBeVisible();
    expect(screen.queryByRole("textbox", { name: /search inventory/iu })).not.toBeInTheDocument();
  });

  // Office and Admin have the whole catalogue; an old link here lands there.
  it("sends Office to the catalogue instead", async () => {
    setDesktopViewport(true);
    renderAt("/stock", { role: "Office" });

    expect(await screen.findByRole("heading", { name: "Stock" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Parts" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("the phone's Scan button", () => {
  // The Goods in page runs its own scanner inside its batch; a second one that
  // ignored the batch would be one control quietly doing two different things.
  it("stays out of the way on the Goods in page", async () => {
    setDesktopViewport(false);
    renderAt("/stock-capture", { role: "Office", features: { stockCapture: true } });

    const bar = await screen.findByRole("navigation", { name: "Main" });
    expect(within(bar).getByRole("button", { name: "Scan an item" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("is ready on every other page", async () => {
    setDesktopViewport(false);
    renderAt("/jobs", { role: "Engineer" });

    const bar = await screen.findByRole("navigation", { name: "Main" });
    expect(within(bar).getByRole("button", { name: "Scan an item" })).toHaveAttribute(
      "aria-disabled",
      "false",
    );
  });
});

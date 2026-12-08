import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AuthenticatedSession } from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";

import type { ApiClient } from "../api/ApiClient";
import { StockControlProviders } from "../app/App";
import type { AuthClient, SessionOutcome, SignInCredentials } from "../auth/auth-types";
import { createFakeApiClient, type RecordedRequest } from "../test/fake-api";
import { ImportItemsPage } from "./ImportItemsPage";

const sessionFor = (role: "Office" | "Engineer"): AuthenticatedSession => ({
  user: {
    id: "user-1",
    username: "sam",
    email: "sam@example.com",
    displayName: "Sam Field",
    role,
    profilePhotoUrl: null,
    mustChangePassword: false,
  },
  issuedAt: "2026-07-30T09:00:00.000Z",
  expiresAt: "2026-07-30T21:00:00.000Z",
});

class StubAuthClient implements AuthClient {
  public constructor(private readonly session: AuthenticatedSession) {}

  public getSession(signal: AbortSignal): Promise<SessionOutcome | null> {
    signal.throwIfAborted();
    return Promise.resolve({ session: this.session, features: { stockCapture: false } });
  }

  public signIn(credentials: SignInCredentials): Promise<SessionOutcome> {
    void credentials;
    return Promise.resolve({ session: this.session, features: { stockCapture: false } });
  }

  public signOut(): Promise<void> {
    return Promise.resolve();
  }
}

const preview = {
  ready: 2,
  skipped: 1,
  problems: 1,
  withOpeningQuantity: 1,
  fileProblem: null,
  rows: [
    {
      row: 3,
      name: "Flux",
      partNumber: "FX-1",
      openingQuantity: "x",
      locationName: null,
      outcome: "Problem",
      reason: "Quantity is not a number",
    },
    {
      row: 4,
      name: "Elbow again",
      partNumber: "CE-15",
      openingQuantity: null,
      locationName: null,
      outcome: "Skipped",
      reason: "Already in your catalogue",
    },
  ],
};

const renderPage = (api: ApiClient, role: "Office" | "Engineer" = "Office"): void => {
  render(
    <StockControlProviders authClient={new StubAuthClient(sessionFor(role))} apiClient={api}>
      <MemoryRouter initialEntries={["/inventory/import"]}>
        <Routes>
          <Route path="/inventory/import" element={<ImportItemsPage />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );
};

const csvFile = (): File => new File(["Name\nElbow"], "parts.csv", { type: "text/csv" });

describe("importing a parts list", () => {
  it("shows what will happen to each row before anything is saved", async () => {
    const requests: RecordedRequest[] = [];
    renderPage(
      createFakeApiClient({ "/items/import/preview": preview }, (request) =>
        requests.push(request),
      ),
    );

    await userEvent.upload(await screen.findByTestId("import-file"), csvFile());

    expect(await screen.findByText("Row 3: Flux")).toBeVisible();
    expect(screen.getByText("Quantity is not a number")).toBeVisible();
    expect(screen.getByText("Already in your catalogue")).toBeVisible();
    expect(screen.getByRole("button", { name: "Import 2 items" })).toBeEnabled();
    expect(requests.map((request) => request.path)).not.toContain("/items/import");
  });

  it("sends the file again to import, because the server checks it a second time", async () => {
    const requests: RecordedRequest[] = [];
    renderPage(
      createFakeApiClient(
        {
          "/items/import/preview": preview,
          "/items/import": { created: 2, openingQuantities: 1, skipped: 1, problems: 1 },
        },
        (request) => requests.push(request),
      ),
    );

    await userEvent.upload(await screen.findByTestId("import-file"), csvFile());
    await userEvent.click(await screen.findByRole("button", { name: "Import 2 items" }));

    expect(
      await screen.findByText(/2 items were added, 1 with an opening quantity/u),
    ).toBeVisible();
    expect(requests.find((request) => request.path === "/items/import")?.body).toEqual({
      csv: "Name\nElbow",
    });
  });

  it("does not offer to import when nothing in the file is new", async () => {
    renderPage(
      createFakeApiClient({
        "/items/import/preview": { ...preview, ready: 0, withOpeningQuantity: 0 },
      }),
    );

    await userEvent.upload(await screen.findByTestId("import-file"), csvFile());

    expect(await screen.findByRole("button", { name: "Import 0 items" })).toBeDisabled();
    expect(screen.getByText(/nothing new to add/u)).toBeVisible();
  });

  it("explains a file it cannot read instead of showing an empty table", async () => {
    renderPage(
      createFakeApiClient({
        "/items/import/preview": {
          ...preview,
          rows: [],
          fileProblem: 'There is no "Name" column in the first row.',
        },
      }),
    );

    await userEvent.upload(await screen.findByTestId("import-file"), csvFile());

    expect(await screen.findByText(/no "Name" column/u)).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Import \d/u })).toBeNull();
  });

  it("tells an engineer they cannot import rather than showing a form that will fail", async () => {
    renderPage(createFakeApiClient(), "Engineer");

    await waitFor(() => {
      expect(screen.getByText(/needs permission to manage the catalogue and stock/u)).toBeVisible();
    });
    expect(screen.queryByTestId("import-file")).toBeNull();
  });
});

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ItemSummaryView, StockRequestView } from "@stockcontrol/contracts";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import type { ApiClient } from "../api/ApiClient";
import { ApiProvider } from "../api/ApiContext";
import { AuthProvider } from "../auth/AuthContext";
import { createStubAuthClient } from "../test/auth";
import {
  createFakeApiClient,
  testItem,
  testItemDetail,
  testStockRequest,
  type RecordedRequest,
} from "../test/fake-api";
import { StockLevelChip } from "./StockLevelChip";
import { StockRequestDialog } from "./StockRequestDialog";
import { StockRequestList } from "./StockRequestList";

function renderDialog(api: ApiClient, onCreated = vi.fn()): ReturnType<typeof vi.fn> {
  render(
    <ApiProvider client={api}>
      <AuthProvider client={createStubAuthClient({ role: "Engineer" })}>
        <MemoryRouter>
          <StockRequestDialog item={testItemDetail} onClose={vi.fn()} onCreated={onCreated} />
        </MemoryRouter>
      </AuthProvider>
    </ApiProvider>,
  );
  return onCreated;
}

const tee: ItemSummaryView = {
  ...testItem,
  id: "item-tee",
  reference: "ITM-0042",
  name: "22mm tee",
  available: "0.000",
  belowThreshold: true,
};

describe("asking for several parts at once", () => {
  it("sends one plain request when only one part is asked for, as it always did", async () => {
    const requests: RecordedRequest[] = [];
    const onCreated = renderDialog(
      createFakeApiClient({ "/stock-requests": { request: testStockRequest } }, (request) =>
        requests.push(request),
      ),
    );

    await userEvent.type(await screen.findByLabelText(/^Qty/u), "5");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(requests.find((request) => request.path === "/stock-requests")?.body).toMatchObject({
      itemId: testItemDetail.id,
      quantity: "5",
    });
  });

  it("adds another part and sends them together as one basket", async () => {
    const requests: RecordedRequest[] = [];
    const onCreated = renderDialog(
      createFakeApiClient(
        {
          "/items": { rows: [tee], total: 1, limit: 8, offset: 0 },
          "/stock-requests/basket": { requests: [testStockRequest, testStockRequest] },
        },
        (request) => requests.push(request),
      ),
    );

    await userEvent.type(await screen.findByLabelText(/^Qty/u), "5");
    await userEvent.type(screen.getByLabelText("Add another part"), "tee");
    await userEvent.click(await screen.findByRole("option", { name: /22mm tee/u }));

    expect(screen.getByText("None left")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Send request (2 parts)" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(requests.find((request) => request.path === "/stock-requests/basket")?.body).toEqual({
      lines: [
        { itemId: testItemDetail.id, quantity: "5" },
        { itemId: "item-tee", quantity: "1" },
      ],
      jobId: null,
      note: null,
    });
  });

  it("will not send until every part has a quantity", async () => {
    renderDialog(createFakeApiClient({ "/items": { rows: [tee], total: 1, limit: 8, offset: 0 } }));

    await userEvent.type(await screen.findByLabelText(/^Qty/u), "5");
    await userEvent.type(screen.getByLabelText("Add another part"), "tee");
    await userEvent.click(await screen.findByRole("option", { name: /22mm tee/u }));
    await userEvent.clear(screen.getAllByLabelText(/^Qty/u)[1]!);

    expect(screen.getByRole("button", { name: /Send request/u })).toBeDisabled();
  });

  it("repeats the lines of the last basket", async () => {
    const mine = (id: string, itemId: string, batchId: string, at: string): StockRequestView => ({
      ...testStockRequest,
      id,
      itemId,
      batchId,
      createdAt: at,
      quantity: "3.000",
    });
    renderDialog(
      createFakeApiClient({
        "/stock-requests": {
          rows: [
            mine("old", "item-old", "b-old", "2026-07-01T09:00:00.000Z"),
            mine("a", testItemDetail.id, "b-new", "2026-07-20T09:00:00.000Z"),
            mine("b", "item-tee", "b-new", "2026-07-20T09:00:00.000Z"),
          ],
          total: 3,
          limit: 100,
          offset: 0,
        },
      }),
    );

    await userEvent.click(await screen.findByRole("button", { name: "Repeat my last request" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Send request \(2 parts\)/u })).toBeInTheDocument(),
    );
    expect(screen.getAllByLabelText(/^Qty/u).map((box) => (box as HTMLInputElement).value)).toEqual(
      ["3", "3"],
    );
  });
});

describe("the low-stock chip", () => {
  it("says how many are left, and says none when there are none", () => {
    render(
      <>
        <StockLevelChip item={{ belowThreshold: true, available: "2.000" }} />
        <StockLevelChip item={{ belowThreshold: true, available: "0.000" }} />
      </>,
    );

    expect(screen.getByText("Only 2 left")).toBeInTheDocument();
    expect(screen.getByText("None left")).toBeInTheDocument();
  });

  /* A freshly imported catalogue has no stock and no levels; it must not look broken. */
  it("stays quiet for an item with no low-stock level", () => {
    const { container } = render(
      <StockLevelChip item={{ belowThreshold: false, available: "0.000" }} />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});

describe("the review queue", () => {
  it("shows the lines of one basket as one ask", async () => {
    const line = (id: string, name: string): StockRequestView => ({
      ...testStockRequest,
      id,
      itemName: name,
      reference: `REQ-${id}`,
      batchId: "basket-1",
      note: "For the boiler swap",
    });
    render(
      <ApiProvider client={createFakeApiClient()}>
        <AuthProvider client={createStubAuthClient({ role: "Office" })}>
          <MemoryRouter>
            <StockRequestList
              requests={[line("1", "22mm tee"), line("2", "Boiler filter"), testStockRequest]}
              canReview
            />
          </MemoryRouter>
        </AuthProvider>
      </ApiProvider>,
    );

    const basket = await screen.findByTestId("request-basket");

    expect(within(basket).getByText(/asked for 2 parts/u)).toBeInTheDocument();
    expect(within(basket).getAllByRole("button", { name: "Approve" })).toHaveLength(2);
    expect(within(basket).getAllByText(/For the boiler swap/u)).toHaveLength(1);
  });

  /*
   * A top-up is only a request until the office decides it; deciding it moves
   * the parts, so it has to say which store they come out of.
   */
  it("asks which store a van top-up comes from and sends that choice with the approval", async () => {
    const requests: RecordedRequest[] = [];
    const topUp: StockRequestView = {
      ...testStockRequest,
      jobId: null,
      jobNumber: null,
      jobName: null,
      vanId: "van-1",
      vanName: "Van 1",
    };
    render(
      <ApiProvider
        client={createFakeApiClient({ "/stock-requests/req-1/approve": { request: topUp } }, (r) =>
          requests.push(r),
        )}
      >
        <AuthProvider client={createStubAuthClient({ role: "Office" })}>
          <MemoryRouter>
            <StockRequestList requests={[{ ...topUp, id: "req-1" }]} canReview />
          </MemoryRouter>
        </AuthProvider>
      </ApiProvider>,
    );

    expect(await screen.findByText(/top-up for Van 1/u)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByText(/moves this into Van 1/u)).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(dialog).getByRole("combobox", { name: /Take the parts from/u }),
      ).toHaveTextContent("Main store, aisle A, bay 1"),
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Approve" }));

    await waitFor(() =>
      expect(requests.find((r) => r.path === "/stock-requests/req-1/approve")?.body).toMatchObject({
        sourceLocationId: "location-1",
      }),
    );
  });
});

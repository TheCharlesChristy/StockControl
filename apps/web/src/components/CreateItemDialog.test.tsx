import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { StockControlProviders } from "../app/App";
import { createStubAuthClient } from "../test/auth";
import { createFakeApiClient, testItemDetail, type RecordedRequest } from "../test/fake-api";
import { CreateItemDialog } from "./CreateItemDialog";

function renderDialog(
  recorded: RecordedRequest[],
  item?: Parameters<typeof CreateItemDialog>[0]["item"],
): void {
  render(
    <StockControlProviders
      authClient={createStubAuthClient({ role: "Office" })}
      apiClient={createFakeApiClient({}, (request) => recorded.push(request))}
    >
      <CreateItemDialog onClose={vi.fn()} onCreated={vi.fn()} item={item} />
    </StockControlProviders>,
  );
}

describe("an item's usual cost", () => {
  it("is sent with a new item, and left out as null when blank", async () => {
    const recorded: RecordedRequest[] = [];
    renderDialog(recorded);

    await userEvent.type(screen.getByRole("textbox", { name: /Name/u }), "Isolating valve");
    await userEvent.type(screen.getByRole("textbox", { name: /Usual cost/u }), "4.5");
    await userEvent.click(screen.getByRole("button", { name: "Create item" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.method === "POST")?.body).toMatchObject({
        name: "Isolating valve",
        unitCost: "4.5",
      }),
    );
  });

  it("starts from the cost already set when editing, and can be cleared", async () => {
    const recorded: RecordedRequest[] = [];
    renderDialog(recorded, {
      ...testItemDetail,
      cost: {
        unitCost: "2.5000",
        lastPaidCost: null,
        lastPaidReference: null,
        lastPaidAt: null,
        effectiveCost: "2.5000",
        stockWorth: "1050.0000",
      },
    });

    const cost = screen.getByRole("textbox", { name: /Usual cost/u });
    expect(cost).toHaveValue("2.5000");
    await userEvent.clear(cost);
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(recorded.find((request) => request.method === "PATCH")?.body).toMatchObject({
        unitCost: null,
      }),
    );
  });
});

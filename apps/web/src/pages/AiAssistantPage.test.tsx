import { CssBaseline, ThemeProvider } from "@mui/material";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AiStatusResponse, UserRole } from "@stockcontrol/contracts";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { ApiClient } from "../api/ApiClient";
import { ApiProvider } from "../api/ApiContext";
import { AuthProvider } from "../auth/AuthContext";
import { JobPartsPanel } from "../components/ai/JobPartsPanel";
import { createFakeApiClient, type RecordedRequest } from "../test/fake-api";
import { createStubAuthClient } from "../test/auth";
import { stockControlTheme } from "../theme";
import { AiAssistantPage } from "./AiAssistantPage";

const enabledStatus: AiStatusResponse = {
  enabled: true,
  model: "test-model",
  providerHost: "api.example.invalid",
  monthSpendUsd: 1.5,
  monthlyLimitUsd: 20,
  limitReached: false,
};

const askAnswer = {
  answer: "You have 12 elbows.",
  cost: { estimatedCostUsd: 0.0123, priced: true, calls: 1 },
};

function renderWith(client: ApiClient, role: UserRole = "Office", ui = <AiAssistantPage />): void {
  render(
    <ThemeProvider theme={stockControlTheme}>
      <CssBaseline />
      <AuthProvider client={createStubAuthClient({ role })}>
        <ApiProvider client={client}>
          <MemoryRouter>{ui}</MemoryRouter>
        </ApiProvider>
      </AuthProvider>
    </ThemeProvider>,
  );
}

function recordingClient(status: AiStatusResponse, requests: RecordedRequest[]): ApiClient {
  return createFakeApiClient({ "/ai/status": status, "/ai/ask": askAnswer }, (request) => {
    requests.push(request);
  });
}

describe("AI tools page", () => {
  /*
   * The rule the whole feature rests on: nothing that costs money happens
   * unless a person pressed a button. Opening the page may ask for the free
   * status, and must never POST.
   */
  it("sends nothing to the AI provider just by being opened", async () => {
    const requests: RecordedRequest[] = [];
    renderWith(recordingClient(enabledStatus, requests));

    await screen.findByText(/api\.example\.invalid/u);

    expect(requests.every((request) => request.method === "GET")).toBe(true);
    expect(requests.map((request) => request.path)).toEqual(["/ai/status"]);
  });

  it("says where the question goes and how much has been spent this month", async () => {
    renderWith(recordingClient(enabledStatus, []));

    expect(await screen.findByText(/sends your question/u)).toHaveTextContent(
      /api\.example\.invalid \(test-model\).*may use AI credit.*\$1\.50 of \$20\.00/u,
    );
  });

  it("asks once per press and shows the answer with what the press cost", async () => {
    const requests: RecordedRequest[] = [];
    const user = userEvent.setup();
    renderWith(recordingClient(enabledStatus, requests));

    await screen.findByText(/api\.example\.invalid/u);
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();

    await user.type(screen.getByLabelText("Your question"), "How many elbows?");
    await user.click(screen.getByRole("button", { name: "Ask" }));

    expect(await screen.findByText("You have 12 elbows.")).toBeInTheDocument();
    expect(screen.getByText(/about \$0\.01 of AI credit/u)).toBeInTheDocument();
    expect(requests.filter((request) => request.method === "POST")).toHaveLength(1);
    expect(requests.find((request) => request.method === "POST")?.body).toEqual({
      question: "How many elbows?",
    });
  });

  /*
   * Each request costs money and the second answer would silently replace the
   * first, so a second click while the first is still waiting must do nothing.
   */
  it("cannot be pressed again while the first press is still waiting", async () => {
    let posts = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const client = new ApiClient(async (input, init) => {
      const url = typeof input === "string" ? input : String((input as URL).href);
      if (url.endsWith("/ai/status")) {
        return Response.json(enabledStatus);
      }
      if (init?.method === "POST") {
        posts += 1;
      }
      await gate;
      return Response.json(askAnswer);
    });
    const user = userEvent.setup();
    renderWith(client);

    await screen.findByText(/api\.example\.invalid/u);
    await user.type(screen.getByLabelText("Your question"), "How many elbows?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect(screen.getByRole("button", { name: "Working…" })).toBeDisabled();
    release();

    expect(await screen.findByText("You have 12 elbows.")).toBeInTheDocument();
    expect(posts).toBe(1);
  });

  it("keeps the button off when no provider has been set up", async () => {
    const user = userEvent.setup();
    renderWith(
      recordingClient({ ...enabledStatus, enabled: false, model: null, providerHost: null }, []),
    );

    expect(await screen.findByText(/AI is not switched on/u)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Your question"), "Anything");
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
  });

  it("keeps the button off once the monthly limit has been reached", async () => {
    const user = userEvent.setup();
    renderWith(recordingClient({ ...enabledStatus, monthSpendUsd: 20, limitReached: true }, []));

    expect(await screen.findByText(/spending limit has been reached/u)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Your question"), "Anything");
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
  });

  /*
   * A failed press is not retried behind the person's back: each attempt can
   * cost money, so trying again is their call.
   */
  it("shows a failure plainly and does not retry it", async () => {
    let posts = 0;
    const client = new ApiClient((input, init) => {
      const url = typeof input === "string" ? input : String((input as URL).href);
      if (url.endsWith("/ai/status")) {
        return Promise.resolve(Response.json(enabledStatus));
      }
      if (init?.method === "POST") {
        posts += 1;
      }
      return Promise.resolve(
        Response.json(
          { detail: "The AI service could not be reached.", code: "service.unavailable" },
          { status: 503 },
        ),
      );
    });
    const user = userEvent.setup();
    renderWith(client);

    await screen.findByText(/api\.example\.invalid/u);
    await user.type(screen.getByLabelText("Your question"), "How many elbows?");
    await user.click(screen.getByRole("button", { name: "Ask" }));

    expect(await screen.findByText("The AI service could not be reached.")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Ask" })).toBeEnabled();
    });
    expect(posts).toBe(1);
  });

  /*
   * A 422 from the ask route carries "Validation failed" as its headline and
   * the useful sentence in the field errors. Staging showed only the headline,
   * which told the person nothing about what to change.
   */
  it("shows the reason a question was refused, not just that validation failed", async () => {
    const client = new ApiClient((input) => {
      const url = typeof input === "string" ? input : String((input as URL).href);
      if (url.endsWith("/ai/status")) {
        return Promise.resolve(Response.json(enabledStatus));
      }
      return Promise.resolve(
        Response.json(
          {
            detail: "Validation failed",
            code: "request.validation_failed",
            errors: { question: ["Type your question first."] },
          },
          { status: 422 },
        ),
      );
    });
    const user = userEvent.setup();
    renderWith(client);

    await screen.findByText(/api\.example\.invalid/u);
    await user.type(screen.getByLabelText("Your question"), "Hi");
    await user.click(screen.getByRole("button", { name: "Ask" }));

    expect(await screen.findByText("Type your question first.")).toBeInTheDocument();
    expect(screen.queryByText("Validation failed")).not.toBeInTheDocument();
  });

  it("offers an engineer no AI controls, because every press costs the business money", async () => {
    renderWith(
      recordingClient(enabledStatus, []),
      "Engineer",
      <JobPartsPanel initialDescription="Fit a boiler" />,
    );

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Suggest parts" })).not.toBeInTheDocument();
    });
    expect(screen.queryByText(/Suggest parts for this job/u)).not.toBeInTheDocument();
  });
});

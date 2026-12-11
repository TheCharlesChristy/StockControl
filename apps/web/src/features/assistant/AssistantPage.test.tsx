import { CssBaseline, ThemeProvider } from "@mui/material";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  AiStatusResponse,
  AssistantActionView,
  AssistantConversationSummary,
  AssistantMessageView,
  AssistantStreamEvent,
} from "@stockcontrol/contracts";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { ApiClient } from "../../api/ApiClient";
import { ApiProvider } from "../../api/ApiContext";
import { AuthProvider } from "../../auth/AuthContext";
import { createStubAuthClient } from "../../test/auth";
import { stockControlTheme } from "../../theme";
import { setPhoneViewport } from "../../test/setup";
import { discardOfferedPhotos, takeCaptureHandoff } from "../stock-capture/handoff";
import { AssistantPage } from "./AssistantPage";

vi.mock("../../components/ai/ai-images", () => ({
  prepareAiImage: () => Promise.resolve({ base64: "dGVzdA==", mediaType: "image/jpeg" }),
}));

const status = (overrides: Partial<AiStatusResponse> = {}): AiStatusResponse => ({
  enabled: true,
  model: "gpt-test",
  providerHost: "api.example.com",
  monthSpendUsd: 1.5,
  monthlyLimitUsd: 20,
  limitReached: false,
  ...overrides,
});

const json = (body: unknown, statusCode = 200): Response =>
  new Response(JSON.stringify(body), {
    status: statusCode,
    headers: { "content-type": "application/json" },
  });

const stream = (...events: readonly AssistantStreamEvent[]): Response =>
  new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });

const reply = (overrides: Partial<AssistantMessageView> = {}): AssistantMessageView => ({
  id: "m-reply",
  role: "assistant",
  text: "There are 40 elbows in Main store.",
  steps: [],
  actions: [],
  imageCount: 0,
  cost: { estimatedCostUsd: 0.004, priced: true, calls: 1 },
  createdAt: "2026-12-04T10:00:00.000Z",
  ...overrides,
});

const proposal = (overrides: Partial<AssistantActionView> = {}): AssistantActionView => ({
  id: "a-1",
  summary: "Move 6 ea of 22 mm elbow from Main store to the van",
  details: [],
  status: "Pending",
  outcome: null,
  expiresAt: "2026-12-04T10:15:00.000Z",
  ...overrides,
});

interface Calls {
  readonly requests: string[];
  readonly bodies: unknown[];
}

interface Script {
  readonly status?: AiStatusResponse;
  readonly conversations?: readonly AssistantConversationSummary[];
  readonly send?: () => Response;
  readonly decide?: (decision: string) => Response;
}

function renderPage(script: Script = {}): Calls {
  const calls: Calls = { requests: [], bodies: [] };
  const client = new ApiClient((input, init) => {
    const url = typeof input === "string" ? input : String((input as URL).href);
    const path = url.replace("/api/v1", "");
    const method = init?.method ?? "GET";
    calls.requests.push(`${method} ${path}`);
    if (typeof init?.body === "string") calls.bodies.push(JSON.parse(init.body));
    if (path === "/ai/status") return Promise.resolve(json(script.status ?? status()));
    if (path === "/assistant/conversations" && method === "GET") {
      return Promise.resolve(json({ conversations: script.conversations ?? [] }));
    }
    if (path === "/assistant/messages") {
      return Promise.resolve(script.send?.() ?? stream({ type: "done", message: reply() }));
    }
    const decision = /\/assistant\/actions\/[^/]+\/(confirm|cancel)$/u.exec(path)?.[1];
    if (decision !== undefined) {
      return Promise.resolve(
        script.decide?.(decision) ??
          json(
            proposal({
              status: decision === "confirm" ? "Confirmed" : "Cancelled",
              outcome: decision === "confirm" ? "Done. Moved 6 elbows." : null,
            }),
          ),
      );
    }
    if (method === "DELETE") return Promise.resolve(new Response(null, { status: 204 }));
    return Promise.resolve(json({}, 404));
  });
  render(
    <ThemeProvider theme={stockControlTheme}>
      <CssBaseline />
      <ApiProvider client={client}>
        <AuthProvider client={createStubAuthClient()}>
          <MemoryRouter>
            <AssistantPage />
          </MemoryRouter>
        </AuthProvider>
      </ApiProvider>
    </ThemeProvider>,
  );
  return calls;
}

// The footnote under the box names the provider once the status has loaded.
const ready = (): Promise<HTMLElement> =>
  screen.findByText(/shares your message with api.example.com/u);
const openChats = async (): Promise<HTMLElement> => {
  await userEvent.click(await screen.findByRole("button", { name: /^Your chats/u }));
  return screen.findByRole("presentation");
};
const box = (): HTMLElement => screen.getByLabelText("Message to the assistant");
const sends = (calls: Calls): number =>
  calls.requests.filter((request) => request === "POST /assistant/messages").length;

describe("the assistant page", () => {
  it("offers the attached photo and suggested fields after a reply, without starting another request", async () => {
    const preview = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:assistant-test");
    try {
      const calls = renderPage({
        send: () =>
          stream(
            {
              type: "conversation",
              conversation: { id: "photo-chat", title: "Identify part", updatedAt: "x" },
            },
            {
              type: "done",
              message: reply({
                steps: [
                  {
                    id: "s1",
                    label: "Read item from photo",
                    status: "done",
                    detail: null,
                    photoSuggestion: { name: "Copper coupling", partNumber: "CC22" },
                  },
                ],
              }),
            },
          ),
      });
      await ready();
      const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
      await userEvent.upload(input, new File(["photo"], "part.jpg", { type: "image/jpeg" }));
      await screen.findByRole("img", { name: "Photo 1 to send" });
      await userEvent.click(screen.getByRole("button", { name: "Send" }));
      await userEvent.click(await screen.findByRole("button", { name: "Start photo receipt" }));
      const handoff = takeCaptureHandoff();
      expect(handoff).toMatchObject({
        conversationId: "photo-chat",
        name: "Copper coupling",
        partNumber: "CC22",
      });
      expect(handoff?.photos).toHaveLength(1);
      expect(sends(calls)).toBe(1);
    } finally {
      preview.mockRestore();
      discardOfferedPhotos();
    }
  });

  it("opens the catalogue record from a verified lookup even if the answer contains a guessed link", async () => {
    renderPage({
      send: () =>
        stream({
          type: "done",
          message: reply({
            text: "There are 40 elbows. [Item](/items/guessed)",
            steps: [
              {
                id: "s1",
                label: "Item details",
                status: "done",
                detail: null,
                items: [
                  {
                    id: "item-real",
                    reference: "ITM-0040",
                    name: "Elbow",
                    unit: "ea",
                    onHand: "40",
                  },
                ],
              },
            ],
          }),
        }),
    });
    await ready();
    await userEvent.type(box(), "Find the elbow");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("link", { name: "Open item · ITM-0040" })).toHaveAttribute(
      "href",
      "/inventory/item-real",
    );
    expect(screen.queryByRole("link", { name: "Item" })).not.toBeInTheDocument();
  });

  // The owner's hard rule: a paid call only ever follows a press. Loading the
  // page, and choosing a suggestion, must never reach the provider.
  // Charles could not tell how to reach earlier chats or start another on a
  // phone: the only control was an unlabelled icon.
  it("on a phone, shows a labelled chats button and New chat, and the list opens as a sheet", async () => {
    setPhoneViewport();
    renderPage({
      conversations: [{ id: "c-9", title: "Old chat", updatedAt: "2026-12-01T10:00:00.000Z" }],
    });

    expect(await screen.findByRole("button", { name: "New chat" })).toBeInTheDocument();
    const sheet = await openChats();
    expect(within(sheet).getByText("Your chats")).toBeInTheDocument();
    expect(within(sheet).getByText("Older")).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: /^Old chat/u }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Current chat: Old chat/u })).toBeInTheDocument();
    });
  });

  it("finds a chat by part of its title", async () => {
    renderPage({
      conversations: [
        { id: "c-1", title: "Copper pipe reorder", updatedAt: "2026-12-01T10:00:00.000Z" },
        { id: "c-2", title: "Van 2 stock check", updatedAt: "2026-12-01T09:00:00.000Z" },
      ],
    });
    const list = await openChats();

    await userEvent.type(within(list).getByRole("searchbox", { name: "Search your chats" }), "VAN");

    expect(within(list).getByText("Van 2 stock check")).toBeInTheDocument();
    expect(within(list).queryByText("Copper pipe reorder")).not.toBeInTheDocument();

    await userEvent.clear(within(list).getByRole("searchbox", { name: "Search your chats" }));
    await userEvent.type(within(list).getByRole("searchbox", { name: "Search your chats" }), "zzz");
    expect(within(list).getByText(/No chats match/u)).toBeInTheDocument();
  });

  it("copies an answer", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderPage();
    await ready();
    await userEvent.type(box(), "How many elbows?{Enter}");

    await userEvent.click(await screen.findByRole("button", { name: "Copy answer" }));

    expect(writeText).toHaveBeenCalledWith("There are 40 elbows in Main store.");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("sends nothing when it opens, and a suggestion only fills in the message box", async () => {
    const calls = renderPage();

    await ready();
    await userEvent.click(screen.getByRole("button", { name: "What is in the inventory?" }));

    expect(box()).toHaveValue("What is in the inventory?");
    expect(sends(calls)).toBe(0);
  });

  it("says what Send does before it is pressed, including where the message goes", async () => {
    renderPage();

    expect(
      await screen.findByText(/shares your message with api.example.com and may use AI credit/u),
    ).toBeInTheDocument();
  });

  it("shows a streamed answer, and what was looked up", async () => {
    const calls = renderPage({
      send: () =>
        stream(
          {
            type: "conversation",
            conversation: { id: "c-1", title: "What is in the inventory?", updatedAt: "x" },
          },
          {
            type: "step",
            step: { id: "s1", label: "Looked up stock", status: "done", detail: "3 found" },
          },
          { type: "text", delta: "There are 40 " },
          { type: "text", delta: "elbows." },
          {
            type: "done",
            message: reply({
              text: "There are 40 elbows in Main store.",
              steps: [{ id: "s1", label: "Looked up stock", status: "done", detail: "3 found" }],
            }),
          },
        ),
    });
    await ready();

    await userEvent.type(box(), "How many elbows?");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("There are 40 elbows in Main store.")).toBeInTheDocument();
    // Lookups fold away once the answer is in; they open on request.
    await userEvent.click(screen.getByRole("button", { name: "Looked at 1 thing" }));
    expect(screen.getByText(/Looked up stock/u)).toBeInTheDocument();
    expect(screen.queryByText(/of AI credit/u)).not.toBeInTheDocument();
    expect(sends(calls)).toBe(1);
    expect(calls.bodies[0]).toEqual({ text: "How many elbows?" });
    expect(box()).toHaveValue("");
  });

  it("sends with Enter, and keeps Shift+Enter for a new line", async () => {
    const calls = renderPage();
    await ready();

    await userEvent.type(box(), "line one{Shift>}{Enter}{/Shift}line two");
    expect(box()).toHaveValue("line one\nline two");
    expect(sends(calls)).toBe(0);

    await userEvent.type(box(), "{Enter}");
    await waitFor(() => {
      expect(sends(calls)).toBe(1);
    });
  });

  it("shows a proposed change and moves nothing until Confirm is pressed", async () => {
    const calls = renderPage({
      send: () =>
        stream({
          type: "done",
          message: reply({ text: "I have set that up.", actions: [proposal()] }),
        }),
    });
    await ready();
    await userEvent.type(box(), "move 6 elbows to the van{Enter}");

    const card = await screen.findByRole("group", { name: "Proposed change" });
    expect(within(card).getByText(/Move 6 ea of 22 mm elbow/u)).toBeInTheDocument();
    expect(calls.requests.some((request) => request.includes("/confirm"))).toBe(false);

    await userEvent.click(within(card).getByRole("button", { name: "Confirm" }));

    expect(await within(card).findByText("Done. Moved 6 elbows.")).toBeInTheDocument();
    expect(calls.requests).toContain("POST /assistant/actions/a-1/confirm");
    expect(within(card).queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
  });

  it("lets a proposed change be cancelled", async () => {
    const calls = renderPage({
      send: () => stream({ type: "done", message: reply({ actions: [proposal()] }) }),
    });
    await ready();
    await userEvent.type(box(), "move them{Enter}");

    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(await screen.findByText("Cancelled")).toBeInTheDocument();
    expect(calls.requests).toContain("POST /assistant/actions/a-1/cancel");
  });

  it("explains a change that could not be made, in the card", async () => {
    renderPage({
      send: () => stream({ type: "done", message: reply({ actions: [proposal()] }) }),
      decide: () =>
        json(proposal({ status: "Failed", outcome: "There is only 2 ea left in Main store." })),
    });
    await ready();
    await userEvent.type(box(), "move them{Enter}");

    await userEvent.click(await screen.findByRole("button", { name: "Confirm" }));

    expect(await screen.findByText("There is only 2 ea left in Main store.")).toBeInTheDocument();
  });

  // An error banner that also swallowed what somebody had typed would cost
  // them the message as well as the answer.
  it("gives the message back when the server refuses it before anything happened", async () => {
    renderPage({
      send: () =>
        json(
          {
            code: "ai.rate_limited",
            detail: "That is a lot of AI requests in a minute. Wait a little before sending again.",
          },
          429,
        ),
    });
    await ready();

    await userEvent.type(box(), "What is low?{Enter}");

    expect(await screen.findByText(/a lot of AI requests in a minute/u)).toBeInTheDocument();
    await waitFor(() => {
      expect(box()).toHaveValue("What is low?");
    });
    expect(screen.queryByText("What is low?", { selector: "p" })).not.toBeInTheDocument();
  });

  it("shows the reason when the stream itself ends in an error, and keeps what was said so far", async () => {
    renderPage({
      send: () =>
        stream(
          { type: "text", delta: "Looking at" },
          { type: "error", code: "ai.timed_out", message: "The AI provider did not answer." },
        ),
    });
    await ready();

    await userEvent.type(box(), "hello{Enter}");

    expect(await screen.findByText("The AI provider did not answer.")).toBeInTheDocument();
    expect(screen.getByText(/Looking at/u)).toBeInTheDocument();
  });

  it("offers no way to send when no provider is set up", async () => {
    const calls = renderPage({
      status: status({ enabled: false, model: null, providerHost: null }),
    });

    expect(await screen.findByText(/has not been set up yet/u)).toBeInTheDocument();
    expect(box()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(sends(calls)).toBe(0);
  });

  it("pauses sending, but keeps chats readable, once the monthly limit is reached", async () => {
    renderPage({
      status: status({ limitReached: true, monthSpendUsd: 20 }),
      conversations: [{ id: "c-9", title: "Old chat", updatedAt: "2026-12-01T10:00:00.000Z" }],
    });

    expect(await screen.findByText(/spending limit has been reached/u)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    const list = await openChats();
    expect(within(list).getByText("Old chat")).toBeInTheDocument();
  });

  it("opens a saved chat without calling the provider", async () => {
    const client = renderPage({
      conversations: [{ id: "c-9", title: "Old chat", updatedAt: "2026-12-01T10:00:00.000Z" }],
    });
    const list = await openChats();
    await userEvent.click(within(list).getByText("Old chat"));

    // The conversation fetch answers 404 in this script; the point is what was not called.
    await waitFor(() => {
      expect(client.requests).toContain("GET /assistant/conversations/c-9");
    });
    expect(sends(client)).toBe(0);
  });

  it("asks before deleting a chat", async () => {
    const calls = renderPage({
      conversations: [{ id: "c-9", title: "Old chat", updatedAt: "2026-12-01T10:00:00.000Z" }],
    });

    const list = await openChats();
    await userEvent.click(within(list).getByRole("button", { name: "Delete chat: Old chat" }));
    expect(calls.requests).not.toContain("DELETE /assistant/conversations/c-9");

    await userEvent.click(within(list).getByRole("button", { name: "Delete?" }));
    await waitFor(() => {
      expect(calls.requests).toContain("DELETE /assistant/conversations/c-9");
    });
  });
});

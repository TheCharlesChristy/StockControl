import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { ApiClient } from "../api/ApiClient";
import { ApiProvider } from "../api/ApiContext";
import { AuthProvider } from "../auth/AuthContext";
import { createStubAuthClient } from "../test/auth";
import { OfflineEngine } from "./engine";
import { OfflineProvider } from "./OfflineContext";
import { OfflinePrompt, OfflineSettings, OfflineStatusBar } from "./OfflineUi";
import { createMemoryStorage, type QueuedCommand } from "./storage";

const waitingBooking: QueuedCommand = {
  id: "11111111-1111-4111-8111-111111111111",
  userId: "user-engineer",
  kind: "book-out",
  path: "/jobs/job-1/book-out",
  body: {},
  summary: "Book 2 × elbow to Oak Rd",
  performedAt: "2026-12-18T10:00:00.000Z",
  status: "waiting",
  problem: null,
};

function setup(
  role: "Engineer" | "Office" = "Engineer",
  options: {
    readonly queue?: readonly QueuedCommand[];
    readonly enabled?: boolean;
    readonly fetch?: () => Promise<Response>;
  } = {},
): {
  readonly engine: OfflineEngine;
  readonly drop: () => void;
} {
  let listener: ((online: boolean) => void) | undefined;
  const api = new ApiClient(options.fetch ?? (() => Promise.reject(new TypeError("offline"))));
  const storage = createMemoryStorage();
  for (const command of options.queue ?? []) void storage.putQueued(command);
  if (options.enabled === true) void storage.setSetting("enabled", true);
  const engine = new OfflineEngine({
    storage,
    api,
    browser: {
      isOnline: () => true,
      subscribe: (next) => {
        listener = next;

        return () => undefined;
      },
    },
    probe: () => Promise.resolve(false),
  });
  api.attachOffline(engine);

  render(
    <AuthProvider client={createStubAuthClient({ role })}>
      <ApiProvider client={api}>
        <OfflineProvider engine={engine}>
          <OfflineStatusBar />
          <OfflinePrompt />
          <OfflineSettings />
        </OfflineProvider>
      </ApiProvider>
    </AuthProvider>,
  );

  return { engine, drop: () => listener?.(false) };
}

describe("the offline question and switch", () => {
  it("asks an engineer who loses signal, and says what saying yes does and does not do", async () => {
    const { drop } = setup();
    await screen.findByRole("switch", { name: "Work offline on this phone" });

    drop();

    const dialog = await screen.findByRole("dialog", { name: "You have lost signal" });
    expect(within(dialog).getByText(/saves nothing new/u)).toBeInTheDocument();
  });

  it("switches on from the question and shows as on in the profile switch", async () => {
    const { drop } = setup();
    await screen.findByRole("switch", { name: "Work offline on this phone" });
    drop();

    await userEvent.click(await screen.findByRole("button", { name: "Turn on offline mode" }));

    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Work offline on this phone" })).toBeChecked(),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("leaves it off when the engineer says not now, and says nothing more this spell", async () => {
    const { drop } = setup();
    await screen.findByRole("switch", { name: "Work offline on this phone" });
    drop();

    await userEvent.click(await screen.findByRole("button", { name: "Not now" }));
    drop();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Work offline on this phone" })).not.toBeChecked();
  });

  it("can be switched on from the profile while there is signal", async () => {
    setup();

    await userEvent.click(
      await screen.findByRole("switch", { name: "Work offline on this phone" }),
    );

    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Work offline on this phone" })).toBeChecked(),
    );
  });

  it("is not offered to anybody who is not an engineer", async () => {
    const { drop } = setup("Office");
    await waitFor(() =>
      expect(screen.queryByText("Work offline on this phone")).not.toBeInTheDocument(),
    );

    drop();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("tells an engineer with no signal where they stand", async () => {
    const { drop } = setup();
    await screen.findByRole("switch", { name: "Work offline on this phone" });

    drop();

    expect(await screen.findByText(/No signal/u)).toBeInTheDocument();
  });
});

/* A server that is reachable but slow, so the phone stays online and is mid-send. */
const neverAnswers = (): Promise<Response> => new Promise(() => undefined);

describe("what is waiting to be sent", () => {
  const refused: QueuedCommand = {
    ...waitingBooking,
    id: "22222222-2222-4222-8222-222222222222",
    summary: "Finish Oak Rd",
    status: "needs-attention",
    problem: "That job is closed.",
  };

  it("lists each action in plain words, with when it was done", async () => {
    setup("Engineer", { queue: [waitingBooking], enabled: true, fetch: neverAnswers });
    await screen.findByText(/Sending 1 saved action/u);

    await userEvent.click(await screen.findByRole("button", { name: "View list" }));

    const dialog = await screen.findByRole("dialog", { name: "Waiting to send" });
    expect(within(dialog).getByText("Book 2 × elbow to Oak Rd")).toBeInTheDocument();
    expect(within(dialog).getByText(/Waiting for signal/u)).toBeInTheDocument();
  });

  it("says why something was refused, and lets the engineer remove it once they have read it", async () => {
    setup("Engineer", { queue: [refused], enabled: true });
    await screen.findByText(/1 action was not accepted/u);

    await userEvent.click(screen.getByRole("button", { name: "View list" }));
    const dialog = await screen.findByRole("dialog", { name: "Waiting to send" });
    expect(within(dialog).getByText(/That job is closed\./u)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Remove Finish Oak Rd" }));

    expect(await within(dialog).findByText(/Nothing is waiting/u)).toBeInTheDocument();
  });

  /*
   * The saved list is read back when the app opens. Telling somebody "saved on
   * this phone" about something they saved yesterday would be a false alarm.
   */
  it("does not announce something as just saved when it is only being read back", async () => {
    setup("Engineer", { queue: [waitingBooking], enabled: true, fetch: neverAnswers });
    await screen.findByText(/Sending 1 saved action/u);

    expect(screen.queryByText(/Saved on this phone/u)).not.toBeInTheDocument();
  });

  it("can be sent by hand once signal is back", async () => {
    setup("Engineer", { queue: [waitingBooking], enabled: true, fetch: neverAnswers });
    await userEvent.click(await screen.findByRole("button", { name: "View list" }));
    const dialog = await screen.findByRole("dialog", { name: "Waiting to send" });

    expect(within(dialog).getByRole("button", { name: "Sending…" })).toBeDisabled();
  });
});

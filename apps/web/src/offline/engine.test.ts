import { describe, expect, it, vi } from "vitest";

import { ApiClient } from "../api/ApiClient";
import { AuthRequestError } from "../auth/AuthClient";
import type { AuthClient, SessionOutcome } from "../auth/auth-types";
import { offlineAwareAuthClient } from "./offline-clients";
import { OFFLINE_SPELL_GAP_MS, OfflineEngine, type BrowserConnectivity } from "./engine";
import { createMemoryStorage, type OfflineStorage } from "./storage";

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A phone whose signal the test controls. */
function phone(): BrowserConnectivity & { drop(): void; restore(): Promise<void> } {
  let online = true;
  const listeners = new Set<(up: boolean) => void>();

  return {
    isOnline: () => online,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    drop: () => {
      online = false;
      for (const listener of listeners) listener(false);
    },
    /* The engine confirms signal with a probe, which settles a moment later. */
    restore: async () => {
      online = true;
      for (const listener of listeners) listener(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

function setup(options: { readonly enabled?: boolean; readonly fetch?: typeof fetch } = {}): {
  readonly engine: OfflineEngine;
  readonly storage: OfflineStorage;
  readonly connection: ReturnType<typeof phone>;
  readonly clock: { now: number };
  readonly api: ApiClient;
  readonly fetchMock: ReturnType<typeof vi.fn>;
} {
  const storage = createMemoryStorage();
  const connection = phone();
  const clock = { now: 1_000_000 };
  const fetchMock = vi.fn(options.fetch ?? (() => Promise.resolve(json({}))));
  const api = new ApiClient(fetchMock);
  const engine = new OfflineEngine({
    storage,
    api,
    now: () => clock.now,
    browser: connection,
    probe: () => Promise.resolve(true),
  });

  api.attachOffline(engine);
  if (options.enabled === true) void storage.setSetting("enabled", true);

  return { engine, storage, connection, clock, api, fetchMock };
}

const signedIn = async (engine: OfflineEngine): Promise<void> => {
  await engine.start();
  await engine.setUser("engineer-1");
};

describe("when the question about working offline is put", () => {
  it("is not put while the phone has signal", async () => {
    const { engine } = setup();
    await signedIn(engine);

    expect(engine.getSnapshot().promptOpen).toBe(false);
  });

  it("is put when an engineer who has not chosen loses signal", async () => {
    const { engine, connection } = setup();
    await signedIn(engine);

    connection.drop();

    expect(engine.getSnapshot().promptOpen).toBe(true);
  });

  /*
   * The complaint this exists for: on a van drive through poor signal the phone
   * drops and returns every minute, and a question that came back each time
   * would make the app unusable.
   */
  it("is not put again when signal flickers inside one offline spell", async () => {
    const { engine, connection, clock } = setup();
    await signedIn(engine);

    connection.drop();
    engine.dismissPrompt();
    await connection.restore();
    clock.now += 60_000;
    connection.drop();
    expect(engine.getSnapshot().promptOpen).toBe(false);

    await connection.restore();
    clock.now += OFFLINE_SPELL_GAP_MS - 1_000;
    connection.drop();
    expect(engine.getSnapshot().promptOpen).toBe(false);
  });

  it("is put again in a new spell, once the phone has been back online for a while", async () => {
    const { engine, connection, clock } = setup();
    await signedIn(engine);

    connection.drop();
    engine.dismissPrompt();
    await connection.restore();
    clock.now += OFFLINE_SPELL_GAP_MS + 1_000;
    connection.drop();

    expect(engine.getSnapshot().promptOpen).toBe(true);
  });

  it("is put once even if it was never answered and the signal came back", async () => {
    const { engine, connection, clock } = setup();
    await signedIn(engine);

    connection.drop();
    await connection.restore();
    clock.now += 30_000;
    connection.drop();

    expect(engine.getSnapshot().promptOpen).toBe(false);
  });

  it("is not put to somebody who already switched offline mode on", async () => {
    const { engine, connection } = setup({ enabled: true });
    await signedIn(engine);

    connection.drop();

    expect(engine.getSnapshot().promptOpen).toBe(false);
  });

  it("waits for somebody to be signed in if the signal went before they were", async () => {
    const { engine, connection } = setup();
    await engine.start();
    connection.drop();
    expect(engine.getSnapshot().promptOpen).toBe(false);

    await engine.setUser("engineer-1");

    expect(engine.getSnapshot().promptOpen).toBe(true);
  });

  it("goes away when signal returns before it was answered", async () => {
    const { engine, connection } = setup();
    await signedIn(engine);

    connection.drop();
    await connection.restore();

    expect(engine.getSnapshot().promptOpen).toBe(false);
  });
});

describe("saving what an engineer did without signal", () => {
  const booking = {
    id: "11111111-1111-4111-8111-111111111111",
    kind: "book-out" as const,
    path: "/jobs/job-1/book-out",
    body: { itemId: "item-1", sourceLocationId: "van-1", quantity: "2" },
    summary: "Book 2 elbows to Oak Rd",
    performedAt: "2026-12-18T10:00:00.000Z",
  };

  it("sends it when signal returns, with the id and the time it was done", async () => {
    const { engine, connection, fetchMock } = setup({ enabled: true });
    await signedIn(engine);
    connection.drop();

    await engine.enqueue(booking);
    expect(engine.getSnapshot().queue).toHaveLength(1);

    await connection.restore();
    await vi.waitFor(() => expect(engine.getSnapshot().queue).toHaveLength(0));

    const [url, init] = fetchMock.mock.calls.find(([address]) =>
      String(address).endsWith("/jobs/job-1/book-out"),
    ) as [string, RequestInit];
    expect(url).toBe("/api/v1/jobs/job-1/book-out");
    expect(JSON.parse(init.body as string)).toMatchObject({
      itemId: "item-1",
      clientCommandId: booking.id,
      performedAt: booking.performedAt,
    });
    expect(engine.getSnapshot().sentCount).toBe(1);
  });

  it("keeps what the server refuses, with the reason, instead of losing it", async () => {
    const { engine, connection } = setup({
      enabled: true,
      fetch: () =>
        Promise.resolve(
          json(
            {
              detail: "Only 1 of EL-1 are free to take. You asked for 2.",
              code: "stock.insufficient",
            },
            422,
          ),
        ),
    });
    await signedIn(engine);
    connection.drop();
    await engine.enqueue(booking);

    await connection.restore();
    await vi.waitFor(() => expect(engine.getSnapshot().queue[0]?.status).toBe("needs-attention"));

    expect(engine.getSnapshot().queue[0]?.problem).toBe(
      "Only 1 of EL-1 are free to take. You asked for 2.",
    );
    expect(engine.getSnapshot().sentCount).toBe(0);
  });

  /*
   * Found on a real flow: one 502 while the API was restarting turned a saved
   * booking into "Not sent, tell the office" with only a Remove button, and the
   * booking was lost. A server that is not ready says nothing about the action.
   */
  it("keeps an action waiting, in order, when the server is only temporarily unwell", async () => {
    let unwell = true;
    const posts: string[] = [];
    const { engine, connection } = setup({
      enabled: true,
      fetch: (_address, init) => {
        if (init?.method === "POST") posts.push(String(init.method));

        return Promise.resolve(
          unwell && init?.method === "POST" ? json({ detail: "Bad Gateway" }, 502) : json({}),
        );
      },
    });
    await signedIn(engine);
    connection.drop();
    await engine.enqueue(booking);
    await engine.enqueue({ ...booking, id: "22222222-2222-4222-8222-222222222222" });

    await connection.restore();
    await vi.waitFor(() => expect(engine.getSnapshot().sending).toBe(false));

    expect(engine.getSnapshot().queue.map((command) => command.status)).toEqual([
      "waiting",
      "waiting",
    ]);
    expect(posts).toHaveLength(1);

    unwell = false;
    await engine.flush();

    expect(engine.getSnapshot().queue).toEqual([]);
    expect(engine.getSnapshot().sentCount).toBe(2);
  });

  it("stops quietly retrying an action the server keeps failing on", async () => {
    const { engine, connection } = setup({
      enabled: true,
      fetch: () => Promise.resolve(json({ detail: "Something broke." }, 500)),
    });
    await signedIn(engine);
    connection.drop();
    await engine.enqueue(booking);
    await connection.restore();
    await vi.waitFor(() => expect(engine.getSnapshot().sending).toBe(false));

    for (let attempt = 0; attempt < 9; attempt += 1) await engine.flush();

    expect(engine.getSnapshot().queue[0]?.status).toBe("needs-attention");
  });

  it("stops and keeps the rest in order when signal goes again part-way", async () => {
    let calls = 0;
    const { engine, connection } = setup({
      enabled: true,
      fetch: () => {
        calls += 1;

        return calls === 1 ? Promise.resolve(json({})) : Promise.reject(new TypeError("offline"));
      },
    });
    await signedIn(engine);
    connection.drop();
    await engine.enqueue(booking);
    await engine.enqueue({ ...booking, id: "22222222-2222-4222-8222-222222222222" });
    await engine.enqueue({ ...booking, id: "33333333-3333-4333-8333-333333333333" });

    await connection.restore();
    await vi.waitFor(() => expect(engine.getSnapshot().sentCount).toBe(1));
    await vi.waitFor(() => expect(engine.getSnapshot().sending).toBe(false));

    expect(engine.getSnapshot().queue.map((command) => command.id)).toEqual([
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
    ]);
    expect(engine.getSnapshot().queue.every((command) => command.status === "waiting")).toBe(true);
  });

  it("picks up what was waiting when the app is opened again", async () => {
    const { engine, storage } = setup({ enabled: true });
    await storage.putQueued({
      ...booking,
      userId: "engineer-1",
      status: "waiting",
      problem: null,
    });
    await storage.putQueued({
      ...booking,
      id: "44444444-4444-4444-8444-444444444444",
      userId: "somebody-else",
      status: "waiting",
      problem: null,
    });

    await engine.start();
    await engine.setUser("engineer-1");

    /* Sent as soon as the app is open and online, and only their own. */
    await vi.waitFor(() => expect(engine.getSnapshot().sentCount).toBe(1));
    expect((await storage.listQueue()).map((command) => command.userId)).toEqual(["somebody-else"]);
  });
});

describe("what a phone keeps for working offline", () => {
  it("saves nothing at all until offline mode is switched on", async () => {
    const { engine, storage, api } = setup({
      fetch: () => Promise.resolve(json({ jobs: [] })),
    });
    await signedIn(engine);

    await api.listJobs({ status: "Open" });
    await Promise.resolve();

    expect(await storage.getCache("/api/v1/jobs?status=Open")).toBeUndefined();
  });

  it("answers from what was saved when the server cannot be reached", async () => {
    let reachable = true;
    const { engine, api, connection } = setup({
      enabled: true,
      fetch: () =>
        reachable
          ? Promise.resolve(json({ jobs: [{ id: "job-1" }] }))
          : Promise.reject(new TypeError("offline")),
    });
    await signedIn(engine);

    await api.listJobs({ status: "Open" });
    await vi.waitFor(() => expect(engine.getSnapshot().savedAt).not.toBeNull());
    reachable = false;
    connection.drop();

    await expect(api.listJobs({ status: "Open" })).resolves.toEqual({ jobs: [{ id: "job-1" }] });
  });

  it("never shows one person what was saved for another", async () => {
    let reachable = true;
    const { engine, api, storage } = setup({
      enabled: true,
      fetch: () =>
        reachable ? Promise.resolve(json({ jobs: [] })) : Promise.reject(new TypeError("offline")),
    });
    await signedIn(engine);
    await api.listJobs({ status: "Open" });
    await vi.waitFor(() => expect(engine.getSnapshot().savedAt).not.toBeNull());

    await engine.setUser("engineer-2");
    reachable = false;

    await expect(api.listJobs({ status: "Open" })).rejects.toBeInstanceOf(TypeError);
    expect(await storage.getCache("/api/v1/jobs?status=Open")).toMatchObject({
      userId: "engineer-1",
    });
  });

  it("never keeps costs, people or billing", async () => {
    const { engine, api, storage } = setup({
      enabled: true,
      fetch: () => Promise.resolve(json({ users: [] })),
    });
    await signedIn(engine);

    await api.listUsers();
    await Promise.resolve();

    expect(await storage.getCache("/api/v1/users")).toBeUndefined();
  });

  it("removes everything, including what was waiting, when switched off", async () => {
    const { engine, storage } = setup({ enabled: true });
    await signedIn(engine);
    await storage.putCache({ key: "k", userId: "engineer-1", savedAt: "x", data: {} });
    await engine.enqueue({
      id: "55555555-5555-4555-8555-555555555555",
      kind: "finish",
      path: "/jobs/j/finish",
      body: {},
      summary: "Finish Oak Rd",
      performedAt: "2026-12-18T10:00:00.000Z",
    });

    await engine.setEnabled(false);

    expect(await storage.getCache("k")).toBeUndefined();
    expect(await storage.listQueue()).toEqual([]);
    expect(engine.getSnapshot().enabled).toBe(false);
  });

  it("keeps what is waiting, and removes what was saved to read, on sign-out", async () => {
    const { engine, storage } = setup({ enabled: true });
    await signedIn(engine);
    await storage.putCache({ key: "k", userId: "engineer-1", savedAt: "x", data: {} });
    await engine.enqueue({
      id: "66666666-6666-4666-8666-666666666666",
      kind: "finish",
      path: "/jobs/j/finish",
      body: {},
      summary: "Finish Oak Rd",
      performedAt: "2026-12-18T10:00:00.000Z",
    });

    await engine.clearSavedData();

    expect(await storage.getCache("k")).toBeUndefined();
    expect(await storage.listQueue()).toHaveLength(1);
  });
});

describe("booking stock from a phone that may have no signal", () => {
  const job = "job-1";
  const body = { itemId: "item-1", sourceLocationId: "van-1", quantity: "2" };

  it("is an ordinary request, with nothing extra sent, when offline mode is off", async () => {
    const { engine, api, fetchMock } = setup({
      fetch: () => Promise.resolve(json({ transactionId: "t" })),
    });
    await signedIn(engine);

    await api.bookOut(job, body);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual(body);
  });

  /*
   * A request that fails for want of signal may still have reached the server.
   * The saved copy must carry the id the first try used, or the second send
   * would book the stock twice.
   */
  it("saves it with the same id the first try used when the network fails", async () => {
    const { engine, api, fetchMock } = setup({
      enabled: true,
      fetch: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    await signedIn(engine);

    const result = await api.bookOut(job, body, "Book 2 elbows to Oak Rd");

    expect(result).toMatchObject({ queued: true });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const queued = engine.getSnapshot().queue[0];
    expect(JSON.parse(init.body as string)).toMatchObject({ clientCommandId: queued?.id });
    expect(queued?.summary).toBe("Book 2 elbows to Oak Rd");
    expect(engine.getSnapshot().online).toBe(false);
  });

  it("does not wait for a network it already knows is down", async () => {
    const { engine, api, connection, fetchMock } = setup({ enabled: true });
    await signedIn(engine);
    connection.drop();

    const result = await api.putBack(job, {
      itemId: "item-1",
      quantity: "1",
      destinationLocationId: "store",
    });

    expect(result).toMatchObject({ queued: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a refusal instead of saving it, because waiting would not change the answer", async () => {
    const { engine, api } = setup({
      enabled: true,
      fetch: () => Promise.resolve(json({ detail: "That job is closed.", code: "x" }, 422)),
    });
    await signedIn(engine);

    await expect(api.bookOut(job, body)).rejects.toMatchObject({ message: "That job is closed." });
    expect(engine.getSnapshot().queue).toEqual([]);
  });

  it("saves a finished job the same way", async () => {
    const { engine, api, connection } = setup({ enabled: true });
    await signedIn(engine);
    connection.drop();

    const result = await api.finishJob(job, { lines: [] }, "Finish Oak Rd");

    expect(result).toMatchObject({ queued: true });
    expect(engine.getSnapshot().queue[0]).toMatchObject({
      kind: "finish",
      summary: "Finish Oak Rd",
    });
  });
});

describe("saving ahead of time what an engineer will need", () => {
  const item = (id: string, reference: string): Record<string, unknown> => ({
    id,
    reference,
    barcode: `BC-${reference}`,
    partNumber: null,
    name: reference,
  });

  function routes(): (input: RequestInfo | URL) => Promise<Response> {
    return (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

      if (url.includes("/jobs?")) return Promise.resolve(json({ jobs: [{ id: "job-1" }] }));
      if (url.endsWith("/jobs/job-1")) {
        return Promise.resolve(
          json({
            job: {
              id: "job-1",
              reservations: [{ itemId: "item-1" }],
              jobSiteStock: [{ itemId: "item-2" }, {}],
            },
          }),
        );
      }
      if (url.endsWith("/vans")) return Promise.resolve(json({ vans: [{ id: "van-1" }] }));
      if (url.endsWith("/vans/van-1")) {
        return Promise.resolve(json({ van: { id: "van-1", lines: [{ itemId: "item-3" }] } }));
      }
      if (url.endsWith("/items/item-1"))
        return Promise.resolve(json({ item: item("item-1", "EL-1") }));
      if (url.endsWith("/items/item-2"))
        return Promise.resolve(json({ item: item("item-2", "EL-2") }));
      if (url.endsWith("/items/item-3"))
        return Promise.resolve(json({ item: item("item-3", "EL-3") }));

      return Promise.resolve(json({ rows: [], locations: [] }));
    };
  }

  it("keeps the jobs, van and items they will use, and each way of scanning an item", async () => {
    const { engine, storage } = setup({ enabled: true, fetch: routes() });
    await signedIn(engine);

    await engine.prefetch(true);
    await vi.waitFor(async () =>
      expect(await storage.getCache("/api/v1/items/lookup?code=BC-EL-3")).toBeDefined(),
    );

    for (const key of [
      "/api/v1/jobs?status=Open&assignedTo=engineer-1",
      "/api/v1/jobs?status=Open&assignedTo=engineer-1&limit=4",
      "/api/v1/jobs/job-1",
      "/api/v1/vans",
      "/api/v1/vans/van-1",
      "/api/v1/items/item-1",
      "/api/v1/items/lookup?code=EL-1",
      "/api/v1/items/lookup?code=BC-EL-2",
    ]) {
      expect(await storage.getCache(key), key).toBeDefined();
    }
  });

  it("does not ask again straight away, so opening a page is never slowed by it", async () => {
    const { engine, fetchMock, clock } = setup({ enabled: true, fetch: routes() });
    await signedIn(engine);

    await engine.prefetch(true);
    const asked = fetchMock.mock.calls.length;
    await engine.prefetch(false);
    expect(fetchMock.mock.calls.length).toBe(asked);

    clock.now += 11 * 60 * 1_000;
    await engine.prefetch(false);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(asked);
  });

  it("does nothing for somebody who has not switched it on, or when there is no signal", async () => {
    const off = setup({ fetch: routes() });
    await signedIn(off.engine);
    await off.engine.prefetch(true);
    expect(off.fetchMock).not.toHaveBeenCalled();

    const dark = setup({ enabled: true, fetch: routes() });
    await signedIn(dark.engine);
    dark.connection.drop();
    await dark.engine.prefetch(true);
    expect(dark.fetchMock).not.toHaveBeenCalled();
  });

  it("gives up quietly, and tries again next time, if signal goes part-way", async () => {
    const { engine } = setup({
      enabled: true,
      fetch: () => Promise.reject(new TypeError("offline")),
    });
    await signedIn(engine);

    await expect(engine.prefetch(true)).resolves.toBeUndefined();
  });
});

describe("opening the app with no signal", () => {
  const outcome = {
    session: {
      user: { id: "engineer-1", role: "Engineer" },
      issuedAt: "2026-12-18T09:00:00.000Z",
      expiresAt: "2026-12-18T21:00:00.000Z",
    },
    features: { stockCapture: false },
  } as unknown as SessionOutcome;

  it("remembers who was signed in, only once offline mode is on", async () => {
    const off = setup();
    await off.engine.start();
    off.engine.rememberSession(outcome);
    expect(await off.storage.getCache("session")).toBeUndefined();

    const on = setup({ enabled: true });
    await on.engine.start();
    on.engine.rememberSession(outcome);
    await vi.waitFor(async () => expect(await on.storage.getCache("session")).toBeDefined());
  });

  it("brings that person back, and who they are, so what was saved for them can be shown", async () => {
    const { engine, storage } = setup({ enabled: true });
    await engine.start();
    engine.rememberSession(outcome);
    await vi.waitFor(async () => expect(await storage.getCache("session")).toBeDefined());

    await expect(engine.recallSession()).resolves.toEqual(outcome);
    expect(engine.getSnapshot().userId).toBe("engineer-1");
  });

  it("says nothing was saved when it was not switched on", async () => {
    const { engine } = setup();

    await expect(engine.recallSession()).resolves.toBeUndefined();
  });
});

describe("the sign-in client around the real one", () => {
  const session = {
    session: {
      user: { id: "engineer-1", role: "Engineer" },
      issuedAt: "x",
      expiresAt: "y",
    },
    features: { stockCapture: false },
  } as unknown as SessionOutcome;

  function wrapped(inner: Partial<AuthClient>): {
    readonly client: AuthClient;
    readonly engine: OfflineEngine;
  } {
    const { engine, storage } = setup({ enabled: true });
    void storage.putCache({ key: "session", userId: "engineer-1", savedAt: "x", data: session });
    const base: AuthClient = {
      getSession: () => Promise.resolve(null),
      signIn: () => Promise.resolve(session),
      signOut: () => Promise.resolve(),
    };

    return { client: offlineAwareAuthClient({ ...base, ...inner }, engine), engine };
  }

  it("opens as the last person who was signed in when the server cannot be reached", async () => {
    const { client, engine } = wrapped({
      getSession: () => Promise.reject(new TypeError("Failed to fetch")),
    });

    await expect(client.getSession(new AbortController().signal)).resolves.toEqual(session);
    expect(engine.getSnapshot().online).toBe(false);
  });

  /*
   * A refusal is an answer. If the server says nobody is signed in, showing
   * somebody who is would let a signed-out phone keep working.
   */
  it("does not pretend somebody is signed in when the server says nobody is", async () => {
    const { client } = wrapped({ getSession: () => Promise.resolve(null) });

    await expect(client.getSession(new AbortController().signal)).resolves.toBeNull();
  });

  it("passes on a refusal from the server instead of answering from what was saved", async () => {
    const { client } = wrapped({
      getSession: () => Promise.reject(new AuthRequestError("Session lookup", 500)),
    });

    await expect(client.getSession(new AbortController().signal)).rejects.toBeInstanceOf(
      AuthRequestError,
    );
  });

  it("fails as before when there is nothing saved to open as", async () => {
    const { engine } = setup();
    const client = offlineAwareAuthClient(
      {
        getSession: () => Promise.reject(new TypeError("Failed to fetch")),
        signIn: () => Promise.resolve(session),
        signOut: () => Promise.resolve(),
      },
      engine,
    );

    await expect(client.getSession(new AbortController().signal)).rejects.toBeInstanceOf(TypeError);
  });

  it("keeps what the server says about who is signed in, ready for the next time", async () => {
    const { client } = wrapped({ getSession: () => Promise.resolve(session) });

    await expect(client.getSession(new AbortController().signal)).resolves.toEqual(session);
  });

  it("clears what was saved to read when somebody signs out", async () => {
    const { client, engine } = wrapped({});
    await engine.start();

    await client.signOut();

    await expect(engine.recallSession()).resolves.toBeUndefined();
  });
});

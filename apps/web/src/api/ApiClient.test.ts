import { describe, expect, it, vi } from "vitest";

import { ApiClient, ApiError, SESSION_EXPIRED_EVENT } from "./ApiClient";

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

const clientReturning = (response: Response): ApiClient =>
  new ApiClient(() => Promise.resolve(response));

describe("ApiClient error handling", () => {
  it("maps a Problem Details body onto ApiError", async () => {
    const client = clientReturning(
      new Response(
        JSON.stringify({ detail: "Choose a location.", code: "request.validation_failed" }),
        {
          status: 422,
          headers: { "content-type": "application/json" },
        },
      ),
    );

    await expect(client.dashboard()).rejects.toMatchObject({
      status: 422,
      code: "request.validation_failed",
      message: "Choose a location.",
    });
  });

  /*
   * The reason this file exists. `JSON.parse` used to run before the status
   * was considered, so a proxy answering 502 with an HTML page threw a raw
   * SyntaxError — not an ApiError — and every caller in the app is written to
   * recognise ApiError and nothing else. The result was an unhandled failure
   * with a message about an unexpected token, which is no use to anybody.
   */
  it("turns an HTML gateway error into a readable ApiError", async () => {
    const client = clientReturning(
      new Response("<html><body><h1>502 Bad Gateway</h1></body></html>", {
        status: 502,
        headers: { "content-type": "text/html" },
      }),
    );

    const caught: unknown = await client.dashboard().catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(ApiError);
    expect(caught).toMatchObject({ status: 502 });
    expect((caught as ApiError).message).not.toContain("JSON");
    expect((caught as ApiError).message).toMatch(/not responding properly/iu);
  });

  it("reports an unreadable success body rather than returning nonsense", async () => {
    const client = clientReturning(
      new Response("not json at all", {
        status: 200,
        headers: { "content-type": "text/plain" },
      }),
    );

    await expect(client.dashboard()).rejects.toMatchObject({ code: "response.unreadable" });
  });

  it("accepts an empty body on a successful response", async () => {
    const client = clientReturning(new Response(null, { status: 204 }));

    await expect(client.dashboard()).resolves.toBeUndefined();
  });
});

describe("ApiClient assistant stream", () => {
  const sseResponse = (chunks: readonly string[], status = 200): Response => {
    const encoder = new TextEncoder();
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
          controller.close();
        },
      }),
      { status, headers: { "content-type": "text/event-stream" } },
    );
  };

  it("hands over each event as it arrives, even when one is split across reads", async () => {
    const client = clientReturning(
      sseResponse([
        'data: {"type":"text","del',
        'ta":"Hel"}\n\n: keep-alive\n\ndata: {"type":"text","delta":"lo"}\n\n',
        'data: {"type":"text","delta":"!"}',
      ]),
    );
    const seen: unknown[] = [];

    await client.assistantSend({ text: "hi" }, (event) => seen.push(event));

    expect(seen).toEqual([
      { type: "text", delta: "Hel" },
      { type: "text", delta: "lo" },
      { type: "text", delta: "!" },
    ]);
  });

  it("ignores a piece a proxy injected that is not JSON", async () => {
    const client = clientReturning(
      sseResponse(["data: <html>\n\n", 'data: {"type":"text","delta":"ok"}\n\n']),
    );
    const seen: unknown[] = [];

    await client.assistantSend({ text: "hi" }, (event) => seen.push(event));

    expect(seen).toEqual([{ type: "text", delta: "ok" }]);
  });

  it("rejects with the server's own wording when the message is refused before a stream begins", async () => {
    const client = clientReturning(
      new Response(
        JSON.stringify({ code: "ai.budget_exhausted", detail: "The limit has been reached." }),
        {
          status: 429,
          headers: { "content-type": "application/json" },
        },
      ),
    );

    await expect(client.assistantSend({ text: "hi" }, () => undefined)).rejects.toMatchObject({
      status: 429,
      code: "ai.budget_exhausted",
    });
  });

  it("turns an HTML error page in place of a stream into a readable failure", async () => {
    const client = clientReturning(new Response("<html>504</html>", { status: 504 }));

    await expect(client.assistantSend({ text: "hi" }, () => undefined)).rejects.toMatchObject({
      status: 504,
    });
  });

  it("asks for an event stream and sends the cookie, so the session is what authorises it", async () => {
    let seen: RequestInit | undefined;
    const client = new ApiClient((_url, init) => {
      seen = init;
      return Promise.resolve(sseResponse([]));
    });

    await client.assistantSend({ text: "hi" }, () => undefined);

    expect(seen?.credentials).toBe("include");
    expect((seen?.headers as Record<string, string>).Accept).toBe("text/event-stream");
  });
});

/*
 * Each call names the right address and verb and sends what it was given. These
 * are the calls behind vans, undo, put back, finishing a job and alerts, where a
 * wrong path would fail only at a stockroom door and not in any screen test that
 * stubs the client.
 */
describe("ApiClient calls for vans, undo, finishing a job and alerts", () => {
  const body = {
    van: { id: "van-1" },
    vans: [],
    job: { id: "job-1" },
    alerts: [],
    unreadCount: 0,
    preferences: [],
  };

  const calls: { readonly method: string; readonly url: string; readonly body: unknown }[] = [];
  const client = new ApiClient((url, init) => {
    calls.push({
      method: init?.method ?? "GET",
      url: urlOf(url),
      body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined,
    });

    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  });

  it("sends each one to its own route", async () => {
    await client.undoBookOut(["t-1", "t-2"]);
    await client.putBack("job-1", { itemId: "i", quantity: "2", destinationLocationId: "l" });
    await client.finishJob("job-1", { lines: [{ itemId: "i", used: "1", putBack: "0" }] });
    await client.listAlerts();
    await client.markAlertsRead();
    await client.markAlertsRead(["a-1"]);
    await client.getAlertPreferences();
    await client.setAlertPreference("LowStock", false);
    await client.getVan("van-1");
    await client.createVan({ name: "Van 2" });
    await client.updateVan("van-1", { name: "Renamed" });
    await client.setVanDrivers("van-1", ["u-1"]);
    await client.setVanLevels("van-1", [{ itemId: "i", level: "4" }]);

    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      "POST /api/v1/stock/undo-book-out",
      "POST /api/v1/jobs/job-1/put-back",
      "POST /api/v1/jobs/job-1/finish",
      "GET /api/v1/alerts",
      "POST /api/v1/alerts/read",
      "POST /api/v1/alerts/read",
      "GET /api/v1/alerts/preferences",
      "PUT /api/v1/alerts/preferences",
      "GET /api/v1/vans/van-1",
      "POST /api/v1/vans",
      "PATCH /api/v1/vans/van-1",
      "PUT /api/v1/vans/van-1/drivers",
      "PUT /api/v1/vans/van-1/levels",
    ]);
    expect(calls[0]?.body).toEqual({ transactionIds: ["t-1", "t-2"] });
    expect(calls[4]?.body).toEqual({});
    expect(calls[5]?.body).toEqual({ ids: ["a-1"] });
    expect(calls[7]?.body).toEqual({ preferences: [{ kind: "LowStock", enabled: false }] });
  });
});

describe("ApiClient and an ended session", () => {
  const problem = (status: number): Response =>
    new Response(JSON.stringify({ detail: "Sign in to continue." }), { status });

  it("tells the app when a request is refused because the session has ended", async () => {
    const heard = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, heard);

    await expect(clientReturning(problem(401)).dashboard()).rejects.toBeInstanceOf(ApiError);

    window.removeEventListener(SESSION_EXPIRED_EVENT, heard);
    expect(heard).toHaveBeenCalledOnce();
  });

  // A 401 from the auth endpoints is a wrong password, not an expired session.
  it("does not treat a refused password change as an ended session", async () => {
    const heard = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, heard);

    await expect(
      clientReturning(problem(401)).changePassword({ currentPassword: "a", newPassword: "b" }),
    ).rejects.toBeInstanceOf(ApiError);

    window.removeEventListener(SESSION_EXPIRED_EVENT, heard);
    expect(heard).not.toHaveBeenCalled();
  });

  it("stays quiet for other failures", async () => {
    const heard = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, heard);

    await expect(clientReturning(problem(403)).dashboard()).rejects.toBeInstanceOf(ApiError);

    window.removeEventListener(SESSION_EXPIRED_EVENT, heard);
    expect(heard).not.toHaveBeenCalled();
  });
});

/*
 * A small client for the API's own HTTP interface. The demo data is created by
 * calling the same routes the browser does, so every rule the app enforces
 * (stock cannot go negative, references are allocated by the server, who did
 * what is recorded against a real person) applies to the demo data as well.
 */

export class DemoApiError extends Error {
  public constructor(
    public readonly status: number,
    public readonly route: string,
    detail: string,
  ) {
    super(`${route} answered ${String(status)}: ${detail}`);
    this.name = "DemoApiError";
  }
}

export class DemoClient {
  private cookie = "";

  public constructor(
    private readonly baseUrl: string,
    private readonly origin: string,
  ) {}

  public async signIn(username: string, password: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/api/v1/auth/sign-in`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: this.origin },
      body: JSON.stringify({ username, password }),
    });

    if (!response.ok) {
      throw new DemoApiError(response.status, "sign-in", await detailOf(response));
    }

    const cookies = response.headers.getSetCookie().map((line) => line.split(";")[0] ?? "");
    this.cookie = cookies.join("; ");
  }

  public async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.baseUrl}/api/v1${path}`, {
      method,
      headers: {
        origin: this.origin,
        cookie: this.cookie,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

    if (!response.ok) {
      throw new DemoApiError(response.status, `${method} ${path}`, await detailOf(response));
    }

    return (await response.json()) as T;
  }
}

/** The server's own plain-English message, never the raw body of an unexpected failure. */
async function detailOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown; title?: unknown };
    const text = typeof body.detail === "string" ? body.detail : body.title;
    return typeof text === "string" ? text.slice(0, 200) : "no message";
  } catch {
    return "no message";
  }
}

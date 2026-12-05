import { describe, expect, it, vi } from "vitest";

import { ApiClient, ApiError } from "../../api/ApiClient";
import { newLine, type GoodsLine } from "./goods-in";
import {
  commitCommand,
  messageFor,
  runLimited,
  sendLine,
  SendFailure,
  type CaptureImagePipeline,
} from "./goods-in-pipeline";
import { CaptureUploadError, SourceImageRejectedError } from "./upload/normalise";

const photo = (ordinal: number): GoodsLine["photos"][number] => ({
  ordinal,
  file: new File(["x"], `${String(ordinal)}.jpg`, { type: "image/jpeg" }),
  previewUrl: `blob:${String(ordinal)}`,
  sourceType: "image/jpeg",
  localCodes: [{ value: "123", symbology: "EAN-13", imageOrdinal: ordinal, readerVersion: "t" }],
});

const pathOf = (input: RequestInfo | URL): string =>
  (typeof input === "string" ? input : input instanceof URL ? input.href : input.url).replace(
    "/api/v1",
    "",
  );

const ok = (payload: unknown): Response =>
  new Response(JSON.stringify(payload), { headers: { "content-type": "application/json" } });

const normalised = {
  mediaType: "image/jpeg" as const,
  byteLength: 5,
  width: 10,
  height: 10,
  sha256: "a".repeat(64),
};

describe("sending a line's photographs", () => {
  const session = { id: "sess", status: "AwaitingUpload", expiresAt: "2099-01-01T00:00:00Z" };

  /*
   * The server queues the paid reading when uploads are declared complete, so
   * this order is the order in which money can be spent: a photograph that
   * cannot be re-encoded must fail before any session exists to be left behind.
   */
  it("re-encodes every photograph before it creates anything on the server", async () => {
    const calls: string[] = [];
    const api = new ApiClient((input) => {
      calls.push(pathOf(input));
      return Promise.resolve(ok({}));
    });
    const bad: CaptureImagePipeline = {
      normalise: () =>
        Promise.reject(new SourceImageRejectedError("That photograph is too large.")),
      upload: () => Promise.resolve(),
    };

    await expect(
      sendLine(api, bad, "batch", newLine({ id: "a", sessionKey: "k", photos: [photo(1)] })),
    ).rejects.toMatchObject({ message: "That photograph is too large.", sessionId: null });
    expect(calls).toEqual([]);
  });

  it("starts the session, uploads each photograph to its own grant, then completes", async () => {
    const seen: string[] = [];
    const uploaded: string[] = [];
    const api = new ApiClient((input, init) => {
      const path = pathOf(input);
      const body =
        typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      seen.push(`${init?.method ?? "GET"} ${path}`);
      if (path === "/stock-capture/sessions") {
        expect(body).toMatchObject({ clientSessionId: "k", batchId: "batch", photoCount: 2 });
        expect(body.localCodes).toHaveLength(2);
        return Promise.resolve(ok({ session }));
      }
      if (path.endsWith("/uploads")) {
        return Promise.resolve(
          ok({
            session,
            grants: [2, 1].map((ordinal) => ({
              imageId: `img-${String(ordinal)}`,
              ordinal,
              url: `/u/${String(ordinal)}`,
              mediaType: "image/jpeg",
              expiresAt: session.expiresAt,
            })),
          }),
        );
      }
      return Promise.resolve(ok({ session }));
    });
    const pipe: CaptureImagePipeline = {
      normalise: (file) => Promise.resolve({ file, ...normalised }),
      upload: (grant) => {
        uploaded.push(grant.imageId);
        return Promise.resolve();
      },
    };

    const id = await sendLine(
      api,
      pipe,
      "batch",
      newLine({ id: "a", sessionKey: "k", photos: [photo(1), photo(2)] }),
    );

    expect(id).toBe("sess");
    // Matched by ordinal, not by the order the server happened to list them.
    expect(uploaded).toEqual(["img-1", "img-2"]);
    expect(seen.at(-1)).toBe("POST /stock-capture/sessions/sess/uploads/complete");
  });

  it("reports the session it left behind, so that it can be cancelled", async () => {
    const api = new ApiClient((input) =>
      pathOf(input).endsWith("/uploads")
        ? Promise.resolve(
            new Response(JSON.stringify({ detail: "The photo store is unavailable.", code: "x" }), {
              status: 503,
              headers: { "content-type": "application/json" },
            }),
          )
        : Promise.resolve(ok({ session })),
    );
    const pipe: CaptureImagePipeline = {
      normalise: (file) => Promise.resolve({ file, ...normalised }),
      upload: () => Promise.resolve(),
    };

    const failure = await sendLine(
      api,
      pipe,
      "batch",
      newLine({ id: "a", sessionKey: "k", photos: [photo(1)] }),
    ).catch((caught: unknown) => caught);

    expect(failure).toBeInstanceOf(SendFailure);
    expect(failure).toMatchObject({
      sessionId: "sess",
      message: "The photo store is unavailable.",
    });
  });

  it("fails rather than skipping a photograph the server gave no grant for", async () => {
    const api = new ApiClient((input) =>
      Promise.resolve(
        pathOf(input).endsWith("/uploads") ? ok({ session, grants: [] }) : ok({ session }),
      ),
    );
    const upload = vi.fn(() => Promise.resolve());
    const pipe: CaptureImagePipeline = {
      normalise: (file) => Promise.resolve({ file, ...normalised }),
      upload,
    };

    await expect(
      sendLine(api, pipe, "batch", newLine({ id: "a", sessionKey: "k", photos: [photo(1)] })),
    ).rejects.toMatchObject({ message: expect.stringMatching(/could not be sent/iu) as string });
    expect(upload).not.toHaveBeenCalled();
  });
});

describe("the words shown for a failure", () => {
  it("passes on a message that was written for a person", () => {
    expect(messageFor(new ApiError(409, "x", "That item has changed."), "fallback")).toBe(
      "That item has changed.",
    );
    expect(messageFor(new CaptureUploadError("Check your connection.", true), "fallback")).toBe(
      "Check your connection.",
    );
  });

  /* Anything else is a driver or a network library talking, and may carry a
   * connection string. */
  it("never repeats anything else", () => {
    expect(messageFor(new Error("connect ECONNREFUSED postgres://u:p@db"), "fallback")).toBe(
      "fallback",
    );
  });
});

describe("what is committed", () => {
  const existing = newLine({
    id: "a",
    sessionKey: "k",
    choice: {
      kind: "ExistingItem",
      itemId: "i1",
      candidateId: "c1",
      label: "Hex bolt",
      reference: "ITM-1",
      unit: "ea",
      onHand: "4",
    },
    quantity: "3",
  });

  it("sends the id of an existing item and nothing it was shown", () => {
    expect(commitCommand(existing, "s", "loc", false)).toEqual({
      sessionId: "s",
      selection: { kind: "ExistingItem", itemId: "i1", candidateId: "c1" },
      quantity: "3",
      locationId: "loc",
      acknowledgedDuplicatePartNumber: false,
    });
  });

  it("trims a typed name and unit, and marks a first count only when asked", () => {
    const typed = newLine({
      id: "b",
      sessionKey: "k",
      choice: {
        kind: "NewItem",
        candidateId: null,
        reference: null,
        name: "  Brass tee ",
        unit: " each ",
        barcode: "123",
        partNumber: null,
      },
    });
    expect(commitCommand(typed, "s", "loc", true)).toMatchObject({
      selection: { kind: "NewItem", name: "Brass tee", unit: "each", barcode: "123" },
      openingCount: true,
    });
    expect(commitCommand(typed, "s", "loc", false)).not.toHaveProperty("openingCount");
  });

  it("has nothing to commit for a line with no choice", () => {
    expect(
      commitCommand(newLine({ id: "c", sessionKey: "k", code: "1" }), "s", "loc", false),
    ).toBeNull();
  });
});

describe("running work a few at a time", () => {
  it("never has more than the limit in flight, and does all of it", async () => {
    let active = 0;
    let peak = 0;
    const done: number[] = [];
    await runLimited([1, 2, 3, 4, 5], 2, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      await Promise.resolve();
      active -= 1;
      done.push(n);
    });
    expect(peak).toBe(2);
    expect([...done].sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("copes with nothing to do", async () => {
    await expect(runLimited([], 2, () => Promise.resolve())).resolves.toBeUndefined();
  });
});

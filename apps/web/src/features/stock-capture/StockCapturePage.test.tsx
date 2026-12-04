import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  CommitCaptureEntryResponse,
  ItemDetailView,
  LocationListResponse,
  RecognitionSessionSummaryView,
  RecognitionSessionView,
  StockCaptureBatchView,
} from "@stockcontrol/contracts";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiClient } from "../../api/ApiClient";
import { ApiProvider } from "../../api/ApiContext";
import { AuthProvider } from "../../auth/AuthContext";
import { createStubAuthClient } from "../../test/auth";
import type { BarcodeProvider } from "../scan/barcode/provider";
import { loadCaptureProgress, saveCaptureProgress } from "./capture-storage";
import { discardOfferedPhotos, offerCaptureHandoff } from "./handoff";
import { QUEUE_CHANGED_EVENT } from "./queue-events";
import { StockCapturePage, type CaptureImagePipeline } from "./StockCapturePage";

const noBarcodes: BarcodeProvider = {
  readerVersion: "test-decoder",
  decode: () => Promise.resolve([]),
};

const item: ItemDetailView = {
  id: "item-1",
  reference: "ITM-0001",
  name: "Widget",
  unit: "ea",
  barcode: "5012345678900",
  partNumber: null,
  lowStockThreshold: null,
  isActive: true,
  onHand: "0",
  inStores: "0",
  atJobSites: "0",
  reserved: "0",
  reservedForYou: "0",
  available: "0",
  belowThreshold: false,
  coverPhotoUrl: null,
  balances: [],
  recentTransactions: [],
  photos: [],
};

const locations: LocationListResponse = {
  locations: [
    {
      id: "location-1",
      code: "MAIN-A1",
      name: "Main store",
      kind: "Store",
      jobId: null,
      isActive: true,
      path: "Main store",
    },
  ],
};

const openBatch: StockCaptureBatchView = {
  id: "batch-1",
  status: "Open",
  defaultLocationId: "location-1",
  createdAt: "2026-08-10T09:00:00.000Z",
  closedAt: null,
  sessions: [],
  committedEntryCount: 0,
};

const captureSessionSummary: RecognitionSessionSummaryView = {
  id: "session-1",
  status: "AwaitingUpload",
  photoCount: 1,
  createdAt: "2026-08-10T09:05:00.000Z",
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  committedItemId: null,
  failureCode: null,
};

const exactMatchSessionView: RecognitionSessionView = {
  ...captureSessionSummary,
  status: "ReviewReady",
  batchId: openBatch.id,
  photos: [
    {
      id: "image-1",
      ordinal: 1,
      url: "/api/v1/stock-capture/sessions/session-1/images/image-1",
      mediaType: "image/jpeg",
    },
  ],
  detectedBarcodes: [{ value: item.barcode ?? "", symbology: "EAN_13", imageOrdinal: 1 }],
  candidates: [
    {
      id: "candidate-1",
      rank: 1,
      kind: "InternalItem",
      confidence: "Strong",
      item,
      identity: {
        manufacturer: null,
        name: item.name,
        partNumber: null,
        barcode: item.barcode,
        unit: item.unit,
        variantAttributes: [],
      },
      selectable: true,
      evidence: [
        {
          stage: "Barcode",
          imageOrdinals: [1],
          summary: "Barcode matched exactly",
          sourceUrl: null,
        },
      ],
    },
  ],
  suggestedDraft: null,
  stageReports: [],
  recommendManualEntry: false,
};

const commitResult: CommitCaptureEntryResponse = {
  item,
  transactionId: "txn-1",
  createdItem: false,
  batch: { ...openBatch, committedEntryCount: 1 },
};

const testImagePipeline: CaptureImagePipeline = {
  normalise: (source) =>
    Promise.resolve({
      file: source,
      mediaType: "image/jpeg",
      byteLength: source.size,
      width: 800,
      height: 600,
      sha256: "a".repeat(64),
    }),
  upload: () => Promise.resolve(),
};

/**
 * Every server response this journey needs, canned by exact path. No
 * candidate-fusion machinery is exercised here; the photograph still follows
 * the complete upload and recognition journey even when its barcode matches.
 */
interface StockCaptureApiOptions {
  /** Sees each commit body and decides whether that attempt succeeds, so a
   *  test can make the first one fail the way a dropped response does. */
  readonly trackSession?: boolean;
  readonly onSession?: (body: unknown) => void;
  readonly onEntry?: (body: string) => "fail" | "succeed";
}

function createStockCaptureApi(
  onRequest?: (method: string, path: string) => void,
  options: StockCaptureApiOptions = {},
): ApiClient {
  const json = (payload: unknown, status = 200): Response =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json" },
    });

  let manual = false;
  let trackedBatch = openBatch;
  return new ApiClient((input, init) => {
    const url = typeof input === "string" ? input : String((input as URL).href);
    const path = url.replace("/api/v1", "").split("?")[0] ?? "";
    const method = init?.method ?? "GET";
    onRequest?.(method, path);

    if (path === "/items/lookup") return Promise.resolve(json({ item }));
    if (path === "/locations" && method === "GET") return Promise.resolve(json(locations));
    if (path === "/stock-capture/batches" && method === "POST") {
      return Promise.resolve(json({ batch: openBatch }));
    }
    if (path === "/stock-capture/batches/open" && method === "GET") {
      return Promise.resolve(json({ batch: null }));
    }
    if (path === `/stock-capture/batches/${openBatch.id}` && method === "GET") {
      return Promise.resolve(json({ batch: trackedBatch }));
    }
    if (path === "/stock-capture/sessions" && method === "POST") {
      const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as {
        manual?: boolean;
      };
      manual = body.manual === true;
      options.onSession?.(body);
      if (options.trackSession === true && manual) {
        trackedBatch = {
          ...openBatch,
          sessions: [
            {
              ...captureSessionSummary,
              status: "ReviewReady",
              photoCount: 0,
              thumbnailUrl: null,
              bestGuess: null,
              problem: null,
            },
          ],
        };
      }
      return Promise.resolve(
        json({
          session: manual
            ? { ...captureSessionSummary, status: "ReviewReady", photoCount: 0 }
            : captureSessionSummary,
          exactItemId: null,
        }),
      );
    }
    if (
      path === `/stock-capture/sessions/${captureSessionSummary.id}/uploads` &&
      method === "POST"
    ) {
      return Promise.resolve(
        json({
          session: captureSessionSummary,
          grants: [
            {
              imageId: "image-1",
              ordinal: 1,
              url: `/api/v1/stock-capture/sessions/${captureSessionSummary.id}/uploads/image-1`,
              mediaType: "image/jpeg",
              expiresAt: captureSessionSummary.expiresAt,
            },
          ],
        }),
      );
    }
    if (
      path === `/stock-capture/sessions/${captureSessionSummary.id}/uploads/complete` &&
      method === "POST"
    ) {
      if (options.trackSession === true) {
        trackedBatch = {
          ...openBatch,
          sessions: [
            {
              ...captureSessionSummary,
              status: "ReviewReady",
              thumbnailUrl: null,
              bestGuess: null,
              problem: null,
            },
          ],
        };
      }
      return Promise.resolve(json({ session: { ...captureSessionSummary, status: "Queued" } }));
    }
    if (path === `/stock-capture/sessions/${captureSessionSummary.id}` && method === "GET") {
      return Promise.resolve(
        json({
          session: manual
            ? { ...exactMatchSessionView, photoCount: 0, photos: [], candidates: [] }
            : exactMatchSessionView,
        }),
      );
    }
    if (path === `/stock-capture/batches/${openBatch.id}/entries` && method === "POST") {
      const body = typeof init?.body === "string" ? init.body : "";
      const outcome = options.onEntry?.(body) ?? "succeed";
      if (options.trackSession === true && outcome === "succeed") trackedBatch = commitResult.batch;
      return Promise.resolve(
        outcome === "succeed"
          ? json(commitResult)
          : json({ detail: "That could not be saved just now.", code: "test.transient" }, 503),
      );
    }
    return Promise.resolve(
      json({ detail: `No fake for ${method} ${path}`, code: "test.missing" }, 404),
    );
  });
}

function renderPage(api: ApiClient, barcodeProvider = noBarcodes): ReturnType<typeof render> {
  return render(
    <ApiProvider client={api}>
      <AuthProvider client={createStubAuthClient()}>
        <MemoryRouter>
          <StockCapturePage barcodeProvider={barcodeProvider} imagePipeline={testImagePipeline} />
        </MemoryRouter>
      </AuthProvider>
    </ApiProvider>,
  );
}

/**
 * Photographing an item now begins in the scan sheet, which is where the
 * decision to send anything is taken. One photograph, opted in to, is the
 * shortest complete version of that.
 */
async function photographAndSend(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await waitFor(() => {
    expect(screen.getByRole("button", { name: /add photos/iu })).toBeEnabled();
  });
  await user.click(screen.getByRole("button", { name: /add photos/iu }));

  /* The sheet is a dialog, so it renders in a portal rather than inside the
   * page's own container. Its library input is the way in without a camera. */
  const fileInput = await waitFor(() => {
    const found = document.querySelector('input[type="file"]');
    expect(found).not.toBeNull();
    return found;
  });
  await user.upload(
    fileInput as HTMLInputElement,
    new File(["fake"], "widget.jpg", { type: "image/jpeg" }),
  );

  await user.click(await screen.findByRole("button", { name: /identify with ai/iu }));
}

async function chooseShelfAndUpload(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(await screen.findByRole("button", { name: "Count a shelf" }));
  await user.click(screen.getByRole("button", { name: "Start counting" }));
  await uploadShelfPhoto(user);
}

async function uploadShelfPhoto(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const input = await waitFor(() => {
    const picker = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(picker).not.toBeNull();
    return picker!;
  });
  await user.upload(input, new File(["photo"], "part.jpg", { type: "image/jpeg" }));
}

describe("StockCapturePage", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
    discardOfferedPhotos();
  });

  it("starts a fresh batch when nothing was in progress", async () => {
    const requests: string[] = [];
    renderPage(createStockCaptureApi((method, path) => requests.push(`${method} ${path}`)));

    await waitFor(() => {
      expect(screen.getByText(/nothing is waiting/iu)).toBeInTheDocument();
    });
    expect(requests).toContain("POST /stock-capture/batches");
  });

  it("resumes a batch left in local storage instead of starting a new one", async () => {
    saveCaptureProgress({ batchId: openBatch.id, sessionId: null });
    const requests: string[] = [];
    renderPage(createStockCaptureApi((method, path) => requests.push(`${method} ${path}`)));

    await waitFor(() => {
      expect(screen.getByText(/nothing is waiting/iu)).toBeInTheDocument();
    });
    expect(requests).not.toContain("POST /stock-capture/batches");
    expect(requests).toContain(`GET /stock-capture/batches/${openBatch.id}`);
  });

  it("resumes the edited receipt on remount and submits the saved fields", async () => {
    const user = userEvent.setup();
    const onEntry = vi.fn(() => "succeed" as const);
    const api = createStockCaptureApi(undefined, { onEntry });
    const first = renderPage(api);
    await photographAndSend(user);
    await user.click(await screen.findByRole("button", { name: "Enter details manually" }));
    await user.type(screen.getByLabelText(/^Name/u), "Edited new stock");
    await user.type(screen.getByLabelText(/^Unit/u), "box");
    await user.type(screen.getByLabelText(/^Quantity/u), "7");
    first.unmount();

    renderPage(api);
    expect(await screen.findByLabelText(/^Name/u)).toHaveValue("Edited new stock");
    expect(screen.getByLabelText(/^Unit/u)).toHaveValue("box");
    expect(screen.getByLabelText(/^Quantity/u)).toHaveValue("7");
    await user.click(screen.getByRole("button", { name: "Confirm receipt" }));
    expect(await screen.findByText("Stock received.")).toBeInTheDocument();
    expect(onEntry).toHaveBeenCalledOnce();
    expect(onEntry).toHaveBeenCalledWith(expect.stringContaining('"locationId":"location-1"'));
  });

  it("uses an Assistant photo and suggested fields without sending it to recognition on manual entry", async () => {
    const requests: string[] = [];
    const onSession = vi.fn();
    offerCaptureHandoff({
      identify: false,
      photos: [
        {
          ordinal: 1,
          file: new File(["image"], "test.jpg"),
          previewUrl: "blob:test",
          sourceType: "image/jpeg",
          localCodes: [],
        },
      ],
      name: "Compression coupling",
      partNumber: "CC22",
    });
    renderPage(
      createStockCaptureApi((method, path) => requests.push(`${method} ${path}`), { onSession }),
    );
    expect(await screen.findByRole("img", { name: "Receipt photo 1" })).toBeInTheDocument();
    expect(onSession).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Enter details manually" }));
    expect(await screen.findByLabelText(/^Name/u)).toHaveValue("Compression coupling");
    expect(screen.getByLabelText("Part number")).toHaveValue("CC22");
    expect(screen.getByRole("img", { name: "Receipt photo 1" })).toBeInTheDocument();
    expect(onSession).toHaveBeenCalledWith(
      expect.objectContaining({ manual: true, photoCount: 0 }),
    );
    expect(requests.some((request) => request.includes("/uploads"))).toBe(false);
    expect(screen.getByRole("button", { name: "Confirm receipt" })).toBeDisabled();
  });

  it("keeps a running known count on the same shelf and books it in only on confirmation", async () => {
    const user = userEvent.setup();
    const bodies: string[] = [];
    const onSession = vi.fn();
    renderPage(
      createStockCaptureApi(undefined, {
        trackSession: true,
        onSession,
        onEntry: (body) => {
          bodies.push(body);
          return "succeed";
        },
      }),
      {
        readerVersion: "test-decoder",
        decode: () => Promise.resolve([{ value: item.barcode ?? "", symbology: "EAN_13" }]),
      },
    );

    await chooseShelfAndUpload(user);
    const first = await screen.findByRole("textbox", { name: "Total on shelf" });
    await user.clear(first);
    await user.type(first, "12");
    await user.click(screen.getByRole("button", { name: "Save and scan next" }));
    await uploadShelfPhoto(user);
    expect(await screen.findByRole("textbox", { name: "Total on shelf" })).toHaveValue("12");
    await user.click(screen.getByRole("button", { name: "+1" }));
    await user.click(screen.getByRole("button", { name: "Save count" }));
    expect(bodies).toHaveLength(0);
    expect(onSession).toHaveBeenCalledTimes(1);

    await user.click(await screen.findByRole("button", { name: "Review count" }));
    const review = screen.getByRole("dialog", { name: /Opening stock/ });
    expect(within(review).getByText("Widget · 13 ea")).toBeInTheDocument();
    await user.click(within(review).getByRole("button", { name: "Confirm opening stock" }));
    expect(await screen.findByText("1 item booked in.")).toBeInTheDocument();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain('"openingCount":true');
    expect(bodies[0]).toContain('"quantity":"13"');
    expect(bodies[0]).toContain('"locationId":"location-1"');
  });

  it("keeps the quantity and shelf from an unidentified photo when the user reviews it after returning", async () => {
    const user = userEvent.setup();
    const api = createStockCaptureApi(undefined, { trackSession: true });
    const first = renderPage(api);
    await chooseShelfAndUpload(user);
    await user.click(await screen.findByRole("button", { name: /count, then identify with AI/i }));
    await user.type(await screen.findByRole("textbox", { name: "Total on shelf" }), "6");
    await user.click(screen.getByRole("button", { name: "Save count" }));
    await screen.findByRole("button", { name: "Scan or photograph" });
    first.unmount();

    renderPage(api);
    expect(await screen.findByText("Counting Main store")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Review" }));
    await user.click(await screen.findByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("textbox", { name: "Total on shelf" })).toHaveValue("6");
    expect(screen.getByRole("combobox", { name: /Location/i })).toHaveTextContent("MAIN-A1");
  });

  it("opens a preselected receipt when a chosen photo contains a known barcode", async () => {
    const onSession = vi.fn();
    const user = userEvent.setup();
    renderPage(createStockCaptureApi(undefined, { onSession }), {
      readerVersion: "test-decoder",
      decode: () => Promise.resolve([{ value: item.barcode ?? "", symbology: "EAN_13" }]),
    });
    await user.click(await screen.findByRole("button", { name: "Add photos" }));
    const picker = await waitFor(() => {
      const input = document.querySelector<HTMLInputElement>('input[type="file"]');
      expect(input).not.toBeNull();
      return input!;
    });
    await user.upload(picker, new File(["label"], "label.jpg", { type: "image/jpeg" }));
    const selected = await screen.findByRole("group", { name: "Item being received" });
    expect(selected).toHaveTextContent(item.reference);
    expect(onSession).toHaveBeenCalledWith(
      expect.objectContaining({ manual: true, photoCount: 0 }),
    );
    expect(screen.getByRole("button", { name: "Confirm receipt" })).toBeDisabled();
  });

  it("runs a barcode match through the full photo pipeline and commits a receipt", async () => {
    const user = userEvent.setup();
    renderPage(createStockCaptureApi());

    await photographAndSend(user);

    await waitFor(
      () => {
        expect(screen.getByText(item.name)).toBeInTheDocument();
      },
      { timeout: 3_000 },
    );

    await user.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => {
      expect(screen.getByLabelText(/^Quantity/u)).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText(/^Quantity/u), "5");
    await user.click(screen.getByRole("button", { name: /confirm receipt/iu }));

    await waitFor(() => {
      expect(screen.getByText("Stock received.")).toBeInTheDocument();
      expect(screen.getByText(item.reference)).toBeInTheDocument();
    });
  });

  /*
   * The bug this covers: `clientEntryId` used to be minted inside the commit
   * handler, so a retry after a lost or failed response carried a key the
   * server had never seen and was written as a second receipt. One delivery,
   * two stock movements, no way to tell from the screen.
   */
  it("retries a failed confirmation under the same idempotency key", async () => {
    const user = userEvent.setup();
    const entryBodies: string[] = [];
    let commitAttempts = 0;

    const api = createStockCaptureApi(undefined, {
      onEntry: (body) => {
        entryBodies.push(body);
        commitAttempts += 1;
        return commitAttempts === 1 ? "fail" : "succeed";
      },
    });

    renderPage(api);

    await photographAndSend(user);

    await waitFor(() => {
      expect(screen.getByText(item.name)).toBeInTheDocument();
    });
    await user.click(screen.getByText(item.name));

    await waitFor(() => {
      expect(screen.getByLabelText(/^Quantity/u)).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText(/^Quantity/u), "5");

    await user.click(screen.getByRole("button", { name: /confirm receipt/iu }));
    await waitFor(() => {
      expect(screen.getByText("That could not be saved just now.")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /confirm receipt/iu }));
    await waitFor(() => {
      expect(screen.getByText("Stock received.")).toBeInTheDocument();
    });

    expect(entryBodies).toHaveLength(2);
    const keys = entryBodies.map(
      (body) => (JSON.parse(body) as { clientEntryId: string }).clientEntryId,
    );
    expect(keys[0]).toBe(keys[1]);
  });

  it("tells the sidebar when the queue has been read", async () => {
    const heard = vi.fn();
    window.addEventListener(QUEUE_CHANGED_EVENT, heard);
    try {
      renderPage(createStockCaptureApi());
      await waitFor(() => {
        expect(screen.getByText(/nothing is waiting/iu)).toBeInTheDocument();
      });
      expect(heard).toHaveBeenCalled();
    } finally {
      window.removeEventListener(QUEUE_CHANGED_EVENT, heard);
    }
  });

  /*
   * The queue used to end in a "Finish this delivery" button that only flipped
   * a status on the server. Nothing in the page may call that route any more.
   */
  it("never closes the batch behind the person's back", async () => {
    const requests: string[] = [];
    renderPage(createStockCaptureApi((method, path) => requests.push(`${method} ${path}`)));

    await waitFor(() => {
      expect(screen.getByText(/nothing is waiting/iu)).toBeInTheDocument();
    });
    expect(requests.some((entry) => entry.endsWith("/complete"))).toBe(false);
    expect(screen.queryByRole("button", { name: /finish/iu })).not.toBeInTheDocument();
  });

  /*
   * Clearing the stored batch id here meant a refresh immediately after
   * adding an item abandoned the batch that item had gone into.
   */
  it("keeps the batch recoverable after a receipt is confirmed", async () => {
    const user = userEvent.setup();
    renderPage(createStockCaptureApi());

    await photographAndSend(user);
    await waitFor(() => {
      expect(screen.getByText(item.name)).toBeInTheDocument();
    });
    await user.click(screen.getByText(item.name));
    await waitFor(() => {
      expect(screen.getByLabelText(/^Quantity/u)).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText(/^Quantity/u), "5");
    await user.click(screen.getByRole("button", { name: /confirm receipt/iu }));

    await waitFor(() => {
      expect(screen.getByText("Stock received.")).toBeInTheDocument();
    });
    expect(loadCaptureProgress()).toEqual({ batchId: openBatch.id, sessionId: null });
  });
});

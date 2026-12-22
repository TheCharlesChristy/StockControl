import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  AiStatusResponse,
  CommitCaptureEntryRequest,
  ItemDetailView,
  ItemSummaryView,
  RecognitionQueueRowView,
  RecognitionSessionStatus,
  RecognitionSessionView,
  StockCaptureBatchStatus,
  StockCaptureBatchView,
} from "@stockcontrol/contracts";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiClient } from "../../api/ApiClient";
import { ApiProvider } from "../../api/ApiContext";
import { AuthProvider } from "../../auth/AuthContext";
import { createStubAuthClient } from "../../test/auth";
import { testItem, testItemDetail } from "../../test/fake-api";
import type { BarcodeProvider } from "../scan/barcode/provider";
import { saveQuantity, saveReceivingStore } from "./capture-storage";
import { GoodsInPage } from "./GoodsInPage";
import type { CaptureImagePipeline } from "./goods-in-pipeline";
import { setDesktopViewport } from "../../test/setup";
import { discardOfferedPhotos, offerCaptureHandoff } from "./handoff";
import { QUEUE_CHANGED_EVENT } from "./queue-events";

const BATCH_ID = "11111111-1111-4111-8111-111111111111";
const KNOWN_CODE = "5012345678900";

const known: ItemDetailView = {
  ...testItemDetail,
  id: "item-known",
  reference: "ITM-0001",
  name: "Hex bolt",
  unit: "ea",
  onHand: "4",
  isActive: true,
};

const locations = (stores: readonly string[]): unknown => ({
  locations: stores.map((name) => ({
    id: `loc-${name}`,
    code: name,
    name,
    kind: "Store",
    jobId: null,
    isActive: true,
    path: name,
  })),
});

const decoder = (codeFor: (file: Blob) => string | null): BarcodeProvider => ({
  readerVersion: "test-decoder",
  decode: (file) => {
    const value = codeFor(file);
    return Promise.resolve(value === null ? [] : [{ value, symbology: "EAN-13" }]);
  },
});

const pipeline: CaptureImagePipeline = {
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

interface Reading {
  readonly name: string | null;
  readonly band?: "Strong" | "Possible" | "Weak";
  readonly partNumber?: string;
  /** The AI provider could not answer, and this is what the worker recorded. */
  readonly unavailable?: string;
}

interface ServerOptions {
  readonly stores?: readonly string[];
  readonly ai?: Partial<AiStatusResponse>;
  /** What each photographed item turns out to be, in the order they are sent. */
  readonly readings?: readonly Reading[];
  readonly existingSessions?: readonly RecognitionQueueRowView[];
  /** Other intakes the person already has, open or finished. */
  readonly otherIntakes?: readonly OtherIntake[];
  readonly onEntry?: (body: CommitCaptureEntryRequest) => Response | null;
  readonly failUploads?: boolean;
  /** Only the first upload request fails, as a dropped connection would. */
  readonly failFirstUpload?: boolean;
  /** What the catalogue returns for the known barcode. */
  readonly knownItem?: ItemDetailView;
  /** What the catalogue search has to offer. `false` makes the search fail. */
  readonly catalogue?: readonly ItemSummaryView[] | false;
}

interface OtherIntake {
  readonly id: string;
  readonly status?: StockCaptureBatchStatus;
  readonly label?: string | null;
  readonly defaultLocationId?: string | null;
  readonly createdAt?: string;
  readonly closedAt?: string | null;
  readonly sessions?: readonly RecognitionQueueRowView[];
  readonly entries?: readonly {
    readonly name: string;
    readonly quantity: string;
    readonly unit: string;
  }[];
}

interface FakeBatch {
  readonly id: string;
  status: StockCaptureBatchStatus;
  label: string | null;
  defaultLocationId: string | null;
  readonly createdAt: string;
  closedAt: string | null;
  entries: { name: string; quantity: string; unit: string; itemId: string; createdItem: boolean }[];
}

interface Recorded {
  readonly method: string;
  readonly path: string;
  readonly body: Record<string, unknown>;
}

/**
 * A small in-memory stand-in for the capture routes. It keeps enough state for
 * the journeys below to mean something: a session exists after it is started,
 * is read after its uploads are completed, and is committed by an entry.
 */
const createServer = (
  options: ServerOptions = {},
): { readonly api: ApiClient; readonly calls: Recorded[] } => {
  const calls: Recorded[] = [];
  const sessions = new Map<
    string,
    {
      status: RecognitionSessionStatus;
      photoCount: number;
      reading: Reading | null;
      batchId: string;
    }
  >();
  const batches = new Map<string, FakeBatch>([
    [
      BATCH_ID,
      {
        id: BATCH_ID,
        status: "Open",
        label: null,
        defaultLocationId: null,
        createdAt: "2026-12-05T10:00:00Z",
        closedAt: null,
        entries: [],
      },
    ],
  ]);
  for (const other of options.otherIntakes ?? []) {
    batches.set(other.id, {
      id: other.id,
      status: other.status ?? "Open",
      label: other.label ?? null,
      defaultLocationId: other.defaultLocationId ?? null,
      createdAt: other.createdAt ?? "2026-12-05T09:00:00Z",
      closedAt: other.closedAt ?? null,
      entries: (other.entries ?? []).map((entry, index) => ({
        ...entry,
        itemId: `item-other-${String(index)}`,
        createdItem: false,
      })),
    });
  }
  let sent = 0;
  let failedOnce = false;
  for (const row of options.existingSessions ?? []) {
    sessions.set(row.id, {
      status: row.status,
      photoCount: row.photoCount,
      reading: null,
      batchId: BATCH_ID,
    });
  }
  for (const other of options.otherIntakes ?? []) {
    for (const row of other.sessions ?? []) {
      sessions.set(row.id, {
        status: row.status,
        photoCount: row.photoCount,
        reading: null,
        batchId: other.id,
      });
    }
  }
  const json = (payload: unknown, status = 200): Response =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json" },
    });

  const summary = (id: string): RecognitionQueueRowView => {
    const session = sessions.get(id)!;
    return {
      id,
      status: session.status,
      photoCount: session.photoCount,
      createdAt: "2026-12-05T10:00:00Z",
      expiresAt: "2099-12-06T10:00:00Z",
      committedItemId: null,
      failureCode: null,
      thumbnailUrl: null,
      bestGuess: null,
      problem: sessions.get(id)?.reading?.unavailable ?? null,
    };
  };

  const view = (id: string): RecognitionSessionView => {
    const session = sessions.get(id)!;
    const reading = session.reading;
    return {
      ...summary(id),
      batchId: session.batchId,
      photos: [],
      detectedBarcodes: [],
      candidates:
        reading === null || reading.name === null
          ? []
          : [
              {
                id: `cand-${id}`,
                rank: 1,
                kind: "ExternalDraft",
                confidence: reading.band ?? "Possible",
                item: null,
                identity: {
                  manufacturer: null,
                  name: reading.name,
                  partNumber: reading.partNumber ?? null,
                  barcode: null,
                  unit: null,
                  variantAttributes: [],
                },
                selectable: true,
                evidence: [],
              },
            ],
      suggestedDraft: null,
      stageReports:
        reading?.unavailable === undefined
          ? []
          : [
              {
                stage: "Vlm",
                outcome: "Unavailable",
                imageOrdinal: null,
                observations: [reading.unavailable],
              },
            ],
      recommendManualEntry: false,
    };
  };

  const batch = (id: string = BATCH_ID): StockCaptureBatchView => {
    const held = batches.get(id)!;
    return {
      id,
      status: held.status,
      label: held.label,
      defaultLocationId: held.defaultLocationId,
      createdAt: held.createdAt,
      closedAt: held.closedAt,
      sessions: [...sessions.entries()]
        .filter(([, session]) => session.batchId === id)
        .map(([sessionId]) => summary(sessionId)),
      committedEntryCount: held.entries.length,
      entries: held.entries.map((entry) => ({
        itemId: entry.itemId,
        reference: "ITM-0001",
        name: entry.name,
        unit: entry.unit,
        quantity: `${entry.quantity}.000`,
        createdItem: entry.createdItem,
        committedAt: "2026-12-05T10:30:00Z",
      })),
    };
  };

  const api = new ApiClient((input, init) => {
    const url = typeof input === "string" ? input : String((input as URL).href);
    const path = url.replace("/api/v1", "").split("?")[0] ?? "";
    const method = init?.method ?? "GET";
    const body = (typeof init?.body === "string" ? JSON.parse(init.body) : {}) as Record<
      string,
      unknown
    >;
    calls.push({ method, path, body });

    if (path === "/ai/status") {
      return Promise.resolve(
        json({
          enabled: true,
          model: "gpt-test",
          providerHost: "api.test",
          monthSpendUsd: 0,
          monthlyLimitUsd: null,
          limitReached: false,
          ...options.ai,
        }),
      );
    }
    if (path === "/items" && method === "GET") {
      if (options.catalogue === false) {
        return Promise.resolve(json({ detail: "Search is down.", code: "x" }, 500));
      }
      const words = (new URL(url, "http://x").searchParams.get("search") ?? "")
        .toLowerCase()
        .split(/\s+/u)
        .filter((word) => word !== "");
      const rows = (options.catalogue ?? []).filter((item) =>
        words.every((word) => item.name.toLowerCase().includes(word)),
      );
      return Promise.resolve(json({ rows, total: rows.length, limit: 9, offset: 0 }));
    }
    if (path === "/locations") return Promise.resolve(json(locations(options.stores ?? ["Van 2"])));
    if (path === "/items/lookup") {
      const code = new URL(url, "http://x").searchParams.get("code");
      return Promise.resolve(
        code === KNOWN_CODE
          ? json({ item: options.knownItem ?? known })
          : json({ detail: "No such item.", code: "item.not_found" }, 404),
      );
    }
    if (path === "/stock-capture/batches/open") return Promise.resolve(json({ batch: batch() }));
    if (path === "/stock-capture/intakes") {
      return Promise.resolve(
        json({
          intakes: [...batches.values()].map((held) => ({
            id: held.id,
            status: held.status,
            label: held.label,
            defaultLocationId: held.defaultLocationId,
            createdAt: held.createdAt,
            closedAt: held.closedAt,
            addedCount: held.entries.length,
          })),
        }),
      );
    }
    if (path === "/stock-capture/batches" && method === "POST") {
      const id = body.clientBatchId as string;
      batches.set(id, {
        id,
        status: "Open",
        label: (body.label as string | undefined) ?? null,
        defaultLocationId: body.defaultLocationId as string | null,
        createdAt: new Date().toISOString(),
        closedAt: null,
        entries: [],
      });
      return Promise.resolve(json({ batch: batch(id) }, 201));
    }
    const batchMatch = /^\/stock-capture\/batches\/([^/]+)(\/.*)?$/u.exec(path);
    if (batchMatch !== null && batches.has(batchMatch[1]!)) {
      const id = batchMatch[1]!;
      const held = batches.get(id)!;
      const rest = batchMatch[2] ?? "";
      if (rest === "" && method === "GET") return Promise.resolve(json({ batch: batch(id) }));
      if (rest === "" && method === "PATCH") {
        if ("label" in body) held.label = body.label as string | null;
        if ("defaultLocationId" in body)
          held.defaultLocationId = body.defaultLocationId as string | null;
        return Promise.resolve(json({ batch: batch(id) }));
      }
      if (rest === "/complete" && method === "POST") {
        const unfinished = [...sessions.values()].some(
          (session) =>
            session.batchId === id &&
            session.status !== "Committed" &&
            session.status !== "Cancelled" &&
            session.status !== "Expired",
        );
        if (unfinished) {
          return Promise.resolve(json({ detail: "Not everything is finished.", code: "x" }, 409));
        }
        held.status = "Completed";
        held.closedAt = new Date().toISOString();
        return Promise.resolve(json({ batch: batch(id) }));
      }
    }
    if (path === "/stock-capture/sessions" && method === "POST") {
      const id = body.clientSessionId as string;
      const manual = body.manual === true;
      sessions.set(id, {
        status: manual ? "ReviewReady" : "AwaitingUpload",
        photoCount: body.photoCount as number,
        reading: null,
        batchId: body.batchId as string,
      });
      return Promise.resolve(json({ session: summary(id), exactItemId: null }));
    }
    const sessionMatch = /^\/stock-capture\/sessions\/([^/]+)(\/.*)?$/u.exec(path);
    if (sessionMatch !== null) {
      const id = sessionMatch[1]!;
      const rest = sessionMatch[2] ?? "";
      if (!sessions.has(id)) return Promise.resolve(json({ detail: "Gone", code: "x" }, 404));
      if (rest === "" && method === "GET") return Promise.resolve(json({ session: view(id) }));
      if (rest === "/uploads") {
        if (options.failUploads === true || (options.failFirstUpload === true && !failedOnce)) {
          failedOnce = true;
          return Promise.resolve(
            json({ detail: "The photo store is unavailable.", code: "x" }, 503),
          );
        }
        return Promise.resolve(
          json({
            session: summary(id),
            grants: [
              {
                imageId: `img-${id}`,
                ordinal: 1,
                url: `/x/${id}`,
                mediaType: "image/jpeg",
                expiresAt: "2099-12-06T10:00:00Z",
              },
            ],
          }),
        );
      }
      if (rest === "/uploads/complete") {
        const session = sessions.get(id)!;
        session.status = "ReviewReady";
        session.reading = options.readings?.[sent] ?? { name: null };
        sent += 1;
        return Promise.resolve(json({ session: summary(id) }));
      }
      if (rest === "/cancel") {
        sessions.get(id)!.status = "Cancelled";
        return Promise.resolve(json({ session: summary(id) }));
      }
    }
    const entryMatch = /^\/stock-capture\/batches\/([^/]+)\/entries$/u.exec(path);
    if (entryMatch !== null && method === "POST") {
      const id = entryMatch[1]!;
      const refused = options.onEntry?.(body as unknown as CommitCaptureEntryRequest) ?? null;
      if (refused !== null) return Promise.resolve(refused);
      const request = body as unknown as CommitCaptureEntryRequest;
      const selection = request.selection;
      const item =
        selection.kind === "ExistingItem"
          ? known
          : { ...known, id: "item-new", name: selection.name, unit: selection.unit };
      batches.get(id)!.entries.push({
        name: item.name,
        unit: item.unit,
        quantity: request.quantity,
        itemId: item.id,
        createdItem: selection.kind === "NewItem",
      });
      const session = sessions.get(request.sessionId);
      if (session !== undefined) session.status = "Committed";
      return Promise.resolve(
        json({
          item,
          transactionId: "txn",
          createdItem: selection.kind === "NewItem",
          batch: batch(id),
        }),
      );
    }
    return Promise.resolve(
      json({ detail: `No fake for ${method} ${path}`, code: "test.missing" }, 404),
    );
  });

  return { api, calls };
};

const renderPage = (api: ApiClient, barcodeProvider = decoder(() => null)): void => {
  render(
    <ApiProvider client={api}>
      <AuthProvider client={createStubAuthClient()}>
        <MemoryRouter>
          <GoodsInPage barcodeProvider={barcodeProvider} imagePipeline={pipeline} />
        </MemoryRouter>
      </AuthProvider>
    </ApiProvider>,
  );
};

const photoFile = (name: string): File => new File([name], `${name}.jpg`, { type: "image/jpeg" });

const choosePhotos = async (
  user: ReturnType<typeof userEvent.setup>,
  ...names: string[]
): Promise<void> => {
  await user.upload(
    await screen.findByTestId("goods-photo-input"),
    names.map((name) => photoFile(name)),
  );
};

const visible = (node: HTMLElement): boolean => {
  try {
    expect(node).toBeVisible();
    return true;
  } catch {
    return false;
  }
};

const lines = (): HTMLElement[] => screen.queryAllByTestId("goods-line");
const writes = (calls: readonly Recorded[]): string[] =>
  calls.filter(({ method }) => method !== "GET").map(({ method, path }) => `${method} ${path}`);
const entries = (calls: readonly Recorded[]): CommitCaptureEntryRequest[] =>
  calls
    .filter(({ path, method }) => method === "POST" && path.endsWith("/entries"))
    .map(({ body }) => body as unknown as CommitCaptureEntryRequest);

describe("Goods in", () => {
  beforeEach(() => {
    window.localStorage.clear();
    let counter = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:p-${String(counter++)}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  });

  afterEach(() => {
    discardOfferedPhotos();
    vi.restoreAllMocks();
  });

  it("opens on an empty list that says what to do", async () => {
    renderPage(createServer().api);
    expect(await screen.findByText(/nothing on the list yet/iu)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /scan or photograph/iu })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /identify/iu })).not.toBeInTheDocument();
  });

  describe("a barcode the catalogue already knows", () => {
    /*
     * The point of the design: a known item costs nothing and needs nothing.
     * Nothing may be sent for reading, and the only writes are the ones the
     * Add press makes.
     */
    it("is filled in at once, costs nothing, and is added with one press", async () => {
      const user = userEvent.setup();
      const { api, calls } = createServer();
      renderPage(
        api,
        decoder(() => KNOWN_CODE),
      );

      await choosePhotos(user, "bolt");

      const row = await screen.findByTestId("goods-line");
      expect(within(row).getByText("Hex bolt")).toBeInTheDocument();
      expect(within(row).getByText("In catalogue")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /identify/iu })).not.toBeInTheDocument();
      expect(writes(calls)).toEqual([]);

      await user.click(await screen.findByRole("button", { name: /^add 1 item to van 2$/iu }));

      // Everything on it went in, so the intake closes itself and shows what it did.
      expect(await screen.findByText(/1 item added/iu)).toBeInTheDocument();
      expect(screen.getByText("Hex bolt")).toBeInTheDocument();
      expect(screen.getByText("1 ea")).toBeInTheDocument();
      expect(entries(calls)).toHaveLength(1);
      expect(entries(calls)[0]).toMatchObject({
        selection: { kind: "ExistingItem", itemId: "item-known", candidateId: null },
        quantity: "1",
        locationId: "loc-Van 2",
        acknowledgedDuplicatePartNumber: false,
      });
      // A match has no photographs, so it rides on a session of its own with none.
      expect(
        calls.some(({ path, body }) => path === "/stock-capture/sessions" && body.manual === true),
      ).toBe(true);
      expect(calls.some(({ path }) => path.endsWith("/uploads"))).toBe(false);
    });

    it("counts a second scan of the same item as one more, not a second line", async () => {
      const user = userEvent.setup();
      renderPage(
        createServer().api,
        decoder(() => KNOWN_CODE),
      );

      await choosePhotos(user, "a");
      await screen.findByTestId("goods-line");
      await choosePhotos(user, "b");

      await waitFor(() => {
        expect(screen.getByRole("textbox", { name: /quantity/iu })).toHaveValue("2");
      });
      expect(lines()).toHaveLength(1);
    });

    it("refuses an archived item rather than listing something that cannot be received", async () => {
      const user = userEvent.setup();
      renderPage(
        createServer({ knownItem: { ...known, isActive: false } }).api,
        decoder(() => KNOWN_CODE),
      );

      await choosePhotos(user, "bolt");

      expect(await screen.findByText(/hex bolt is archived/iu)).toBeInTheDocument();
      expect(lines()).toHaveLength(0);
    });
  });

  describe("photographs", () => {
    it("are held on the device, and the Identify press says exactly what it sends and where", async () => {
      const user = userEvent.setup();
      const { api, calls } = createServer();
      renderPage(api);

      await choosePhotos(user, "one", "two");

      expect(await screen.findAllByText("Not identified yet")).toHaveLength(2);
      expect(screen.getByRole("button", { name: "Identify 2 with AI" })).toBeEnabled();
      expect(
        screen.getByText(/sends 2 photos to api\.test \(gpt-test\) and uses ai credit/iu),
      ).toBeInTheDocument();
      // Taking a photograph is not sending it, and is never a paid act.
      expect(writes(calls)).toEqual([]);
    });

    it("are read together by one press, then added after one yes", async () => {
      const user = userEvent.setup();
      const { api, calls } = createServer({
        readings: [
          { name: "Copper elbow 15mm", partNumber: "CE15" },
          { name: "Isolating valve 22mm" },
        ],
      });
      renderPage(api);

      await choosePhotos(user, "one", "two");
      await user.click(await screen.findByRole("button", { name: "Identify 2 with AI" }));

      expect(await screen.findByText("Copper elbow 15mm?")).toBeInTheDocument();
      expect(screen.getByText("Isolating valve 22mm?")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^add \d/iu })).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Yes, these 2 look right" }));
      await user.click(await screen.findByRole("button", { name: /^add 2 items to van 2$/iu }));

      expect(await screen.findByText("Copper elbow 15mm")).toBeInTheDocument();
      expect(entries(calls).map(({ selection }) => selection)).toMatchObject([
        { kind: "NewItem", name: "Copper elbow 15mm", unit: "each", partNumber: "CE15" },
        { kind: "NewItem", name: "Isolating valve 22mm", unit: "each" },
      ]);
      expect(calls.filter(({ path }) => path.endsWith("/uploads/complete"))).toHaveLength(2);
    });

    /*
     * A Weak reading ("Fitting") is not an answer, so the line says so and asks
     * for a name; the person's own words are then theirs and need no second yes.
     */
    it("ask for a name when nothing could be read, and take it as the person's own word", async () => {
      const user = userEvent.setup();
      const { api, calls } = createServer({ readings: [{ name: null }] });
      renderPage(api);

      await choosePhotos(user, "blur");
      await user.click(await screen.findByRole("button", { name: "Identify 1 with AI" }));

      expect(await screen.findByText("Could not tell what this is")).toBeInTheDocument();
      await user.click(screen.getByText("Type the name"));
      await user.type(screen.getByLabelText("Name"), "Brass tee");
      await user.click(await screen.findByRole("button", { name: /^add 1 item to van 2$/iu }));

      await screen.findByText(/1 item added/iu);
      // The reading finished, so the typed name rides on that session: no
      // second one is needed, and it is not a recogniser candidate.
      expect(calls.some(({ body }) => body.manual === true)).toBe(false);
      expect(entries(calls)[0]).toMatchObject({
        selection: { kind: "NewItem", name: "Brass tee", candidateId: null },
      });
    });

    /*
     * Why this exists: the server only compares part numbers, so a name that is
     * a few words away from an existing item used to create a second copy of it.
     * The search is free, so it runs as a person types and on what the AI read.
     */
    describe("offers the catalogue before a new item is created", () => {
      const elbow: ItemSummaryView = {
        ...testItem,
        id: "item-elbow",
        reference: "ITM-0042",
        name: "Elbow 22mm copper",
        unit: "each",
        onHand: "12",
      };
      const archived: ItemSummaryView = { ...elbow, id: "item-old", isActive: false };

      it("switches a recognised new item to the one already held, and adds to that", async () => {
        const user = userEvent.setup();
        const { api, calls } = createServer({
          readings: [{ name: "Elbow 22mm" }],
          catalogue: [archived, elbow],
        });
        renderPage(api);

        await choosePhotos(user, "elbow");
        await user.click(await screen.findByRole("button", { name: "Identify 1 with AI" }));
        await user.click(await screen.findByText("Yes, that's it"));

        const match = await screen.findByRole("button", {
          name: "Elbow 22mm copper, ITM-0042, 12 each in stock",
        });
        // Archived items cannot receive stock, so they are never offered.
        expect(screen.getAllByText(/ITM-0042/u)).toHaveLength(1);
        await user.click(match);
        await user.click(await screen.findByRole("button", { name: /^add 1 item to van 2$/iu }));

        await screen.findByText(/1 item added/iu);
        expect(entries(calls)[0]).toMatchObject({
          selection: { kind: "ExistingItem", itemId: "item-elbow", candidateId: null },
        });
        expect(screen.queryByText("Already in your catalogue?")).not.toBeInTheDocument();
      });

      it("searches as a name is typed, but not for a couple of letters", async () => {
        const user = userEvent.setup();
        const { api, calls } = createServer({ readings: [{ name: null }], catalogue: [elbow] });
        renderPage(api);

        await choosePhotos(user, "blur");
        await user.click(await screen.findByRole("button", { name: "Identify 1 with AI" }));
        await user.click(await screen.findByText("Type the name"));
        await user.type(screen.getByLabelText("Name"), "El");
        await new Promise((resolve) => setTimeout(resolve, 600));
        expect(calls.some(({ path }) => path === "/items")).toBe(false);

        await user.type(screen.getByLabelText("Name"), "bow");
        expect(await screen.findByText("Already in your catalogue?")).toBeInTheDocument();
        expect(screen.getByText(/Elbow 22mm copper/u)).toBeInTheDocument();
      });

      it("says nothing, and still lets the item be added, when the search fails", async () => {
        const user = userEvent.setup();
        const { api, calls } = createServer({ readings: [{ name: null }], catalogue: false });
        renderPage(api);

        await choosePhotos(user, "blur");
        await user.click(await screen.findByRole("button", { name: "Identify 1 with AI" }));
        await user.click(await screen.findByText("Type the name"));
        await user.type(screen.getByLabelText("Name"), "Brass tee");
        await waitFor(() => expect(calls.some(({ path }) => path === "/items")).toBe(true));
        await user.click(await screen.findByRole("button", { name: /^add 1 item to van 2$/iu }));

        await screen.findByText(/1 item added/iu);
        expect(screen.queryByText("Already in your catalogue?")).not.toBeInTheDocument();
      });
    });

    describe("offers Try again where asking again is the fix", () => {
      it("re-sends a line whose photographs did not go, without pressing Identify again", async () => {
        const user = userEvent.setup();
        const { api, calls } = createServer({
          failFirstUpload: true,
          readings: [{ name: "Brass tee", band: "Possible" }],
        });
        renderPage(api);

        await choosePhotos(user, "tee");
        await user.click(await screen.findByRole("button", { name: "Identify 1 with AI" }));
        expect(await screen.findByText("The photo store is unavailable.")).toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: "Try again" }));

        expect(await screen.findByText("Brass tee?")).toBeInTheDocument();
        // Two sessions were started, never a third: the retry is one press for one line.
        expect(
          calls.filter(
            ({ method, path }) => method === "POST" && path === "/stock-capture/sessions",
          ),
        ).toHaveLength(2);
        expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
      });

      /*
       * Why this exists: on staging the AI key had expired and every line said
       * only that nothing could be told. The reason is the worker's own words,
       * and the way out is another press once someone has mended it.
       */
      it("shows why the AI could not read a line, and reads it again when asked", async () => {
        const user = userEvent.setup();
        const { api } = createServer({
          readings: [
            {
              name: null,
              unavailable:
                "The AI provider says the API key has expired (error 401: expired_secret_key). An administrator needs to replace the key, then press Try again.",
            },
            { name: "Brass tee", band: "Possible" },
          ],
        });
        renderPage(api);

        await choosePhotos(user, "tee");
        await user.click(await screen.findByRole("button", { name: "Identify 1 with AI" }));

        expect(await screen.findByText("The AI could not read this")).toBeInTheDocument();
        expect(
          screen.getByText(/API key has expired \(error 401: expired_secret_key\)/u),
        ).toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: "Try again" }));

        expect(await screen.findByText("Brass tee?")).toBeInTheDocument();
        expect(screen.queryByText(/API key has expired/u)).not.toBeInTheDocument();
      });

      it("does not offer it when the AI answered and simply could not tell", async () => {
        const user = userEvent.setup();
        renderPage(createServer({ readings: [{ name: null }] }).api);

        await choosePhotos(user, "blur");
        await user.click(await screen.findByRole("button", { name: "Identify 1 with AI" }));

        expect(await screen.findByText("Could not tell what this is")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
      });
    });

    it("keep their photographs and say so when they could not be sent", async () => {
      const user = userEvent.setup();
      renderPage(createServer({ failUploads: true }).api);

      await choosePhotos(user, "one");
      await user.click(await screen.findByRole("button", { name: "Identify 1 with AI" }));

      expect(await screen.findByText("The photo store is unavailable.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Identify 1 with AI" })).toBeEnabled();
    });

    it("cancels the server's side of a line that is removed", async () => {
      const user = userEvent.setup();
      const { api, calls } = createServer({ readings: [{ name: "Copper elbow 15mm" }] });
      renderPage(api);

      await choosePhotos(user, "one");
      await user.click(await screen.findByRole("button", { name: "Identify 1 with AI" }));
      await screen.findByText("Copper elbow 15mm?");
      await user.click(screen.getByRole("button", { name: /more for this item/iu }));
      await user.click(await screen.findByRole("menuitem", { name: /remove from the list/iu }));

      await waitFor(() => expect(lines()).toHaveLength(0));
      expect(calls.some(({ path }) => path.endsWith("/cancel"))).toBe(true);
    });
  });

  describe("the Identify press", () => {
    it("is not offered where AI is not set up, and says why", async () => {
      const user = userEvent.setup();
      renderPage(createServer({ ai: { enabled: false } }).api);

      await choosePhotos(user, "one");

      expect(await screen.findByRole("button", { name: "Identify 1 with AI" })).toBeDisabled();
      expect(screen.getByText(/ai is not set up/iu)).toBeInTheDocument();
    });

    it("is not offered once the monthly limit has been reached", async () => {
      const user = userEvent.setup();
      renderPage(createServer({ ai: { limitReached: true } }).api);

      await choosePhotos(user, "one");

      expect(await screen.findByRole("button", { name: "Identify 1 with AI" })).toBeDisabled();
      expect(screen.getByText(/monthly ai limit has been reached/iu)).toBeInTheDocument();
    });
  });

  describe("typing instead of using AI", () => {
    it("lets a photographed item be typed and added without its photo ever being sent", async () => {
      const user = userEvent.setup();
      const { api, calls } = createServer();
      renderPage(api);

      await choosePhotos(user, "tee");
      await user.click(await screen.findByText("Type it myself"));
      await user.type(screen.getByLabelText("Name"), "Brass tee");
      await user.click(await screen.findByRole("button", { name: /^add 1 item to van 2$/iu }));

      await screen.findByText(/1 item added/iu);
      // Only a photo-less session carries it: no uploads, so no AI reading.
      expect(calls.some(({ path }) => path.endsWith("/uploads"))).toBe(false);
      expect(
        calls
          .filter(({ path }) => path === "/stock-capture/sessions")
          .map(({ body }) => body.manual),
      ).toEqual([true]);
      expect(screen.queryByRole("button", { name: /with AI/u })).not.toBeInTheDocument();
    });

    it("can be switched off for the person, which hides Identify and is remembered", async () => {
      const user = userEvent.setup();
      const { api } = createServer();
      renderPage(api);

      await choosePhotos(user, "tee");
      expect(await screen.findByRole("button", { name: "Identify 1 with AI" })).toBeEnabled();

      await user.click(screen.getByRole("switch", { name: "Use AI to read photos" }));

      expect(screen.queryByRole("button", { name: /with AI/u })).not.toBeInTheDocument();
      expect(screen.getByText(/Type what it is\./u)).toBeInTheDocument();
      expect(
        JSON.parse(window.localStorage.getItem("stockcontrol.capture.progress") ?? "{}"),
      ).toMatchObject({
        aiOff: { "user-office": true },
      });

      await user.click(screen.getByRole("switch", { name: "Use AI to read photos" }));
      expect(await screen.findByRole("button", { name: "Identify 1 with AI" })).toBeEnabled();
    });

    it("starts switched off for a person who switched it off before", async () => {
      window.localStorage.setItem(
        "stockcontrol.capture.progress",
        JSON.stringify({ aiOff: { "user-office": true } }),
      );
      const user = userEvent.setup();
      renderPage(createServer().api);

      await choosePhotos(user, "tee");

      expect(await screen.findByText("Type it myself")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /with AI/u })).not.toBeInTheDocument();
      expect(screen.getByRole("switch", { name: "Use AI to read photos" })).not.toBeChecked();
    });
  });

  describe("adding", () => {
    it("asks which store before anything is added, where there is more than one", async () => {
      const user = userEvent.setup();
      renderPage(
        createServer({ stores: ["Van 2", "Workshop"] }).api,
        decoder(() => KNOWN_CODE),
      );

      await choosePhotos(user, "bolt");

      const add = await screen.findByRole("button", { name: /^add 1 item$/iu });
      expect(add).toBeDisabled();
      expect(screen.getByRole("alert")).toHaveTextContent(/choose which store/iu);

      await user.click(screen.getByRole("combobox", { name: /receiving into/iu }));
      await user.click(await screen.findByRole("option", { name: "Workshop" }));

      expect(
        await screen.findByRole("button", { name: /^add 1 item to workshop$/iu }),
      ).toBeEnabled();
      expect(window.localStorage.getItem("stockcontrol.capture.progress")).toContain(
        "loc-Workshop",
      );
    });

    it("remembers the store from last time", async () => {
      saveReceivingStore("user-office", "loc-Workshop");
      renderPage(createServer({ stores: ["Van 2", "Workshop"] }).api);

      expect(await screen.findByRole("combobox", { name: /receiving into/iu })).toHaveTextContent(
        "Workshop",
      );
    });

    it("sends the quantity that was typed", async () => {
      const user = userEvent.setup();
      const { api, calls } = createServer();
      renderPage(
        api,
        decoder(() => KNOWN_CODE),
      );

      await choosePhotos(user, "bolt");
      const quantity = await screen.findByRole("textbox", { name: /quantity/iu });
      await user.clear(quantity);
      await user.type(quantity, "12");
      await user.click(screen.getByRole("button", { name: /^add 1 item to van 2$/iu }));

      await screen.findByText("12 ea");
      expect(entries(calls)[0]).toMatchObject({ quantity: "12" });
    });

    /*
     * Adding a delivery is many commands, and one being refused must not stop
     * the rest or hide itself: the line stays, with the server's reason.
     */
    it("keeps a refused line on the list with the reason, and still adds the others", async () => {
      const user = userEvent.setup();
      let first = true;
      const { api } = createServer({
        readings: [{ name: "Copper elbow 15mm" }, { name: "Isolating valve 22mm" }],
        onEntry: () => {
          if (!first) return null;
          first = false;
          return new Response(
            JSON.stringify({
              detail: "That item has changed since it was shown.",
              code: "capture.item_changed",
            }),
            { status: 409, headers: { "content-type": "application/json" } },
          );
        },
      });
      renderPage(api);

      await choosePhotos(user, "one", "two");
      await user.click(await screen.findByRole("button", { name: "Identify 2 with AI" }));
      await screen.findByText("Copper elbow 15mm?");
      await user.click(screen.getByRole("button", { name: "Yes, these 2 look right" }));
      await user.click(await screen.findByRole("button", { name: /^add 2 items to van 2$/iu }));

      expect(
        await screen.findByText("That item has changed since it was shown."),
      ).toBeInTheDocument();
      expect(await screen.findByText(/of Isolating valve 22mm added/iu)).toBeInTheDocument();
    });

    it("offers the item already using a part number, instead of a dead end", async () => {
      const user = userEvent.setup();
      const { api, calls } = createServer({
        readings: [{ name: "Copper elbow 15mm", partNumber: KNOWN_CODE }],
        onEntry: (body) =>
          body.acknowledgedDuplicatePartNumber
            ? null
            : new Response(
                JSON.stringify({
                  detail: "Validation failed",
                  code: "validation.failed",
                  errors: { partNumber: ["Another active item already uses this part number."] },
                }),
                { status: 422, headers: { "content-type": "application/json" } },
              ),
      });
      renderPage(api);

      await choosePhotos(user, "one");
      await user.click(await screen.findByRole("button", { name: "Identify 1 with AI" }));
      await user.click(await screen.findByRole("button", { name: "Yes, that's it" }));
      await user.click(await screen.findByRole("button", { name: /^add 1 item to van 2$/iu }));

      expect(
        await screen.findByText(/another active item already uses this part number/iu),
      ).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /add as a new item anyway/iu }));
      await user.click(await screen.findByRole("button", { name: /^add 1 item to van 2$/iu }));

      await screen.findByText(/1 item added/iu);
      expect(entries(calls).at(-1)).toMatchObject({ acknowledgedDuplicatePartNumber: true });
    });

    it("lets the person use the existing item instead", async () => {
      const user = userEvent.setup();
      const { api, calls } = createServer({
        readings: [{ name: "Copper elbow 15mm", partNumber: KNOWN_CODE }],
        onEntry: (body) =>
          body.selection.kind === "ExistingItem"
            ? null
            : new Response(
                JSON.stringify({
                  detail: "Validation failed",
                  code: "validation.failed",
                  errors: { partNumber: ["Another active item already uses this part number."] },
                }),
                { status: 422, headers: { "content-type": "application/json" } },
              ),
      });
      renderPage(api);

      await choosePhotos(user, "one");
      await user.click(await screen.findByRole("button", { name: "Identify 1 with AI" }));
      await user.click(await screen.findByRole("button", { name: "Yes, that's it" }));
      await user.click(await screen.findByRole("button", { name: /^add 1 item to van 2$/iu }));
      await user.click(await screen.findByRole("button", { name: /use itm-0001 hex bolt/iu }));
      await user.click(await screen.findByRole("button", { name: /^add 1 item to van 2$/iu }));

      await screen.findByText(/1 item added/iu);
      expect(entries(calls).at(-1)).toMatchObject({
        selection: { kind: "ExistingItem", itemId: "item-known" },
      });
    });

    it("tells the sidebar when the list moves, so its count does not lag", async () => {
      const user = userEvent.setup();
      const heard = vi.fn();
      window.addEventListener(QUEUE_CHANGED_EVENT, heard);
      renderPage(
        createServer().api,
        decoder(() => KNOWN_CODE),
      );
      await choosePhotos(user, "bolt");
      await screen.findByTestId("goods-line");
      expect(heard).toHaveBeenCalled();
      window.removeEventListener(QUEUE_CHANGED_EVENT, heard);
    });
  });

  describe("coming back to it", () => {
    const row = (id: string, status: RecognitionSessionStatus): RecognitionQueueRowView => ({
      id,
      status,
      photoCount: 1,
      createdAt: "2026-12-05T10:00:00Z",
      expiresAt: "2099-12-06T10:00:00Z",
      committedItemId: null,
      failureCode: null,
      thumbnailUrl: null,
      bestGuess: null,
      problem: null,
    });

    it("rebuilds the list from the server after a reload, with the quantity that was typed", async () => {
      saveQuantity("user-office", "sess-ready", "2099-12-06T10:00:00Z", "7");
      renderPage(
        createServer({
          existingSessions: [row("sess-ready", "ReviewReady"), row("sess-dead", "Expired")],
        }).api,
      );

      await waitFor(() => expect(lines()).toHaveLength(2));
      expect(screen.getByText(/too long and was dropped/iu)).toBeInTheDocument();
      expect(screen.getAllByRole("textbox", { name: /quantity/iu })[0]).toHaveValue("7");
    });

    it("takes a photograph handed over by another screen as a held line, never as a send", async () => {
      const { api, calls } = createServer();
      offerCaptureHandoff({
        photos: [
          {
            ordinal: 1,
            file: photoFile("from-scan"),
            previewUrl: "blob:handoff",
            sourceType: "image/jpeg",
            localCodes: [],
          },
        ],
      });
      renderPage(api);

      expect(await screen.findByText("Not identified yet")).toBeInTheDocument();
      expect(writes(calls)).toEqual([]);
    });

    it("takes an item the Assistant already matched, with nothing left to read", async () => {
      const { api } = createServer();
      offerCaptureHandoff({
        photos: [],
        conversationId: "chat-1",
        item: {
          id: "item-known",
          reference: "ITM-0001",
          name: "Hex bolt",
          unit: "ea",
          onHand: "4",
        },
      });
      renderPage(api);

      expect(await screen.findByText("Hex bolt")).toBeInTheDocument();
      expect(screen.getByText("In catalogue")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /back to the conversation/iu })).toHaveAttribute(
        "href",
        "/assistant?chat=chat-1",
      );
    });

    it("starts from the name the Assistant suggested, without reading anything", async () => {
      const { api } = createServer();
      offerCaptureHandoff({
        photos: [
          {
            ordinal: 1,
            file: photoFile("p"),
            previewUrl: "blob:p",
            sourceType: "image/jpeg",
            localCodes: [],
          },
        ],
        name: "Copper coupling",
        partNumber: "CC22",
      });
      renderPage(api);

      expect(await screen.findByText("Copper coupling")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /identify/iu })).not.toBeInTheDocument();
    });

    it("says so when it cannot be opened at all", async () => {
      const api = new ApiClient(() =>
        Promise.resolve(
          new Response(JSON.stringify({ detail: "x", code: "x" }), {
            status: 500,
            headers: { "content-type": "application/json" },
          }),
        ),
      );
      renderPage(api);
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.queryByText(/nothing on the list yet/iu)).not.toBeInTheDocument();
    });
  });
  describe("several intakes", () => {
    const OTHER_ID = "22222222-2222-4222-8222-222222222222";
    const DONE_ID = "33333333-3333-4333-8333-333333333333";
    const waiting = (id: string): RecognitionQueueRowView => ({
      id,
      status: "ReviewReady",
      photoCount: 1,
      createdAt: "2026-12-05T10:00:00Z",
      expiresAt: "2099-12-06T10:00:00Z",
      committedItemId: null,
      failureCode: null,
      thumbnailUrl: null,
      bestGuess: null,
      problem: null,
    });

    it("shows no list while there is only one intake", async () => {
      renderPage(createServer().api);
      await screen.findByText(/nothing on the list yet/iu);
      expect(screen.queryByRole("navigation", { name: "Intakes" })).not.toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Intake name" })).toHaveValue("");
    });

    it("saves the name a person gives an intake, and clears it when it is emptied", async () => {
      const user = userEvent.setup();
      const { api, calls } = createServer();
      renderPage(api);

      const name = await screen.findByRole("textbox", { name: "Intake name" });
      await user.type(name, "Van 2 delivery{Enter}");
      await waitFor(() =>
        expect(calls.filter(({ method }) => method === "PATCH").map(({ body }) => body)).toEqual([
          { label: "Van 2 delivery" },
        ]),
      );

      await user.clear(name);
      await user.tab();
      await waitFor(() =>
        expect(calls.filter(({ method }) => method === "PATCH").at(-1)?.body).toEqual({
          label: null,
        }),
      );
    });

    it("remembers which store an intake is for, on the intake itself", async () => {
      const user = userEvent.setup();
      const { api, calls } = createServer({ stores: ["Van 2", "Workshop"] });
      renderPage(api);

      await user.click(await screen.findByRole("combobox", { name: /receiving into/iu }));
      await user.click(await screen.findByRole("option", { name: "Workshop" }));

      await waitFor(() =>
        expect(
          calls.some(
            ({ method, body }) => method === "PATCH" && body.defaultLocationId === "loc-Workshop",
          ),
        ).toBe(true),
      );
    });

    it("lists every open intake with what each is waiting for, and switches between them", async () => {
      const user = userEvent.setup();
      renderPage(
        createServer({
          otherIntakes: [
            {
              id: OTHER_ID,
              label: "Workshop restock",
              createdAt: "2026-12-05T09:00:00Z",
              sessions: [waiting("sess-other")],
            },
          ],
          existingSessions: [waiting("sess-main")],
        }).api,
      );

      const list = await screen.findByRole("navigation", { name: "Intakes" });
      expect(within(list).getByText("Workshop restock")).toBeInTheDocument();
      // Both are waiting on a person, and the list says so without opening either. The
      // current intake's readings arrive after the list is drawn, so a slow runner has
      // to be waited for.
      await waitFor(() => {
        expect(within(list).getAllByText("1 needs you")).toHaveLength(2);
      });

      // The newest is in front; the older one is there, just not shown.
      expect(screen.getByRole("textbox", { name: "Intake name" })).toHaveValue("");
      await user.click(within(list).getByRole("button", { name: /workshop restock/iu }));
      expect(await screen.findByDisplayValue("Workshop restock")).toBeVisible();
      expect(within(list).getByRole("button", { name: /workshop restock/iu })).toHaveAttribute(
        "aria-current",
        "true",
      );
    });

    it("keeps reading one intake while another is on screen", async () => {
      /*
       * The reason for having several: press Identify, start the next delivery,
       * and the first carries on by itself. Nothing here switches back to it.
       */
      const user = userEvent.setup();
      const { api, calls } = createServer({ readings: [{ name: "Copper elbow" }] });
      renderPage(api);

      await choosePhotos(user, "elbow");
      await user.click(await screen.findByRole("button", { name: "Identify 1 with AI" }));
      await user.click(screen.getByRole("button", { name: /new intake/iu }));

      const list = await screen.findByRole("navigation", { name: "Intakes" });
      await waitFor(() => expect(within(list).getByText("1 needs you")).toBeInTheDocument());
      expect(calls.some(({ path }) => path.endsWith("/uploads/complete"))).toBe(true);

      // The one in front is the new, empty one.
      expect(screen.getAllByRole("textbox", { name: "Intake name", hidden: true })).toHaveLength(2);
      expect(lines()).toHaveLength(1);
      expect(screen.getByText(/nothing on the list yet/iu)).toBeVisible();
    });

    it("does not open a second empty intake when the one in front is already empty", async () => {
      const user = userEvent.setup();
      const { api, calls } = createServer();
      renderPage(api);

      await user.click(await screen.findByRole("button", { name: /new intake/iu }));

      expect(
        calls.some(({ method, path }) => method === "POST" && path === "/stock-capture/batches"),
      ).toBe(false);
    });

    it("moves an intake to History once everything on it is added, and starts the next from it", async () => {
      const user = userEvent.setup();
      const { api, calls } = createServer({
        stores: ["Van 2"],
        otherIntakes: [
          {
            id: DONE_ID,
            status: "Completed",
            label: "Monday delivery",
            closedAt: "2026-12-04T16:40:00Z",
            createdAt: "2026-12-04T15:00:00Z",
            defaultLocationId: "loc-Van 2",
            entries: [
              { name: "Hex bolt", quantity: "4", unit: "ea" },
              { name: "Brass tee", quantity: "100", unit: "ea" },
            ],
          },
        ],
      });
      renderPage(api);

      // History is reachable from the first moment, even though nothing else is open.
      const list = await screen.findByRole("navigation", { name: "Intakes" });
      await user.click(within(list).getByRole("button", { name: /monday delivery/iu }));

      expect(await screen.findByText("Brass tee")).toBeInTheDocument();
      expect(screen.getByText("100 ea")).toBeInTheDocument();
      expect(screen.getAllByText(/2 items added/iu).length).toBeGreaterThan(0);
      // A finished intake is for looking at: its stock is already in.
      expect(screen.queryByRole("button", { name: /^add /iu })).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: /start a new intake from this/iu }));

      await waitFor(() =>
        expect(
          calls.find(({ method, path }) => method === "POST" && path === "/stock-capture/batches")
            ?.body,
        ).toMatchObject({ label: "Monday delivery", defaultLocationId: "loc-Van 2" }),
      );
      expect(await screen.findByDisplayValue("Monday delivery")).toBeVisible();
      // The earlier empty page is still there, hidden; the new one is in front.
      expect(screen.getAllByText(/nothing on the list yet/iu).filter(visible)).toHaveLength(1);
    });

    it("closes an intake left with everything added but never closed", async () => {
      /*
       * A tab shut between the last Add and the close leaves a batch open with
       * nothing in it to do. It should not sit in the list as an empty intake.
       */
      const { api, calls } = createServer({
        otherIntakes: [
          {
            id: OTHER_ID,
            createdAt: "2026-12-05T11:00:00Z",
            entries: [{ name: "Hex bolt", quantity: "4", unit: "ea" }],
          },
        ],
      });
      renderPage(api);

      await screen.findByText(/nothing on the list yet/iu);
      await waitFor(() =>
        expect(
          calls.some(({ path }) => path === `/stock-capture/batches/${OTHER_ID}/complete`),
        ).toBe(true),
      );
      const list = await screen.findByRole("navigation", { name: "Intakes" });
      expect(within(list).getByText(/1 item added/iu)).toBeInTheDocument();
    });

    it("says so when a name could not be saved", async () => {
      const user = userEvent.setup();
      const { api } = createServer();
      const send = vi.spyOn(api, "updateCaptureBatch").mockRejectedValue(new Error("offline"));
      renderPage(api);

      await user.type(await screen.findByRole("textbox", { name: "Intake name" }), "Pipe{Enter}");

      expect(await screen.findByText(/that name could not be saved/iu)).toBeInTheDocument();
      expect(send).toHaveBeenCalled();
    });

    describe("on a phone", () => {
      beforeEach(() => {
        window.matchMedia = vi.fn((query: string) => ({
          matches: query.includes("max-width"),
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn((): boolean => false),
        }));
      });
      afterEach(() => {
        setDesktopViewport(true);
      });

      it("puts the list behind one button, and warns when another intake is waiting for you", async () => {
        const user = userEvent.setup();
        renderPage(
          createServer({
            otherIntakes: [
              {
                id: OTHER_ID,
                label: "Workshop restock",
                createdAt: "2026-12-05T09:00:00Z",
                sessions: [waiting("sess-other")],
              },
            ],
            existingSessions: [waiting("sess-main")],
          }).api,
        );

        const switcher = await screen.findByRole("button", { name: /intake.*2/iu });
        expect(screen.queryByRole("navigation", { name: "Intakes" })).not.toBeInTheDocument();
        expect(await screen.findByText("1 needs you")).toBeInTheDocument();

        await user.click(switcher);
        await user.click(await screen.findByRole("button", { name: /workshop restock/iu }));

        expect(await screen.findByDisplayValue("Workshop restock")).toBeVisible();
      });
    });
  });
});

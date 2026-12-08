import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SessionFeatures, UserRole } from "@stockcontrol/contracts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiClient } from "../../api/ApiClient";
import { ApiProvider } from "../../api/ApiContext";
import { AuthProvider } from "../../auth/AuthContext";
import { createFakeApiClient, testItemDetail, type RecordedRequest } from "../../test/fake-api";
import { createStubAuthClient } from "../../test/auth";
import type { BarcodeProvider } from "./barcode/provider";
import type { FrameGrabber } from "./frame-grabber";
import type { CapturedPhoto } from "./photo-tray";
import { discardOfferedPhotos, takeCaptureHandoff } from "../stock-capture/handoff";
import { ScanSheet, type ReceivingHandlers } from "./ScanSheet";

const zxing = vi.hoisted(() => ({
  decodeFromConstraints: vi.fn(),
}));

vi.mock("@zxing/browser", () => ({
  BrowserMultiFormatReader: class {
    public decodeFromConstraints = zxing.decodeFromConstraints;
  },
}));

const decodesNothing: BarcodeProvider = {
  readerVersion: "test-decoder",
  decode: () => Promise.resolve([]),
};

const decodes = (value: string): BarcodeProvider => ({
  readerVersion: "test-decoder",
  decode: () => Promise.resolve([{ value, symbology: "EAN-13" }]),
});

/** Stands in for the canvas, which jsdom does not have. */
const shutterTakes = (): FrameGrabber => ({
  grab: () => Promise.resolve(new File(["frame"], "scan.jpg", { type: "image/jpeg" })),
});

/** A catalogue that knows nothing, so a decoded code reaches the dead end. */
const apiMatchingNothing = (): ApiClient =>
  new ApiClient(() =>
    Promise.resolve(
      new Response(JSON.stringify({ detail: "Not found", code: "item.not_found" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      }),
    ),
  );

/** A server that cannot answer: nothing here says the code is unknown. */
const apiFailing = (status: number): ApiClient =>
  new ApiClient(() =>
    Promise.resolve(
      new Response("<html>Bad gateway</html>", {
        status,
        headers: { "content-type": "text/html" },
      }),
    ),
  );

interface RenderOptions {
  readonly role?: UserRole;
  readonly features?: SessionFeatures;
  readonly barcodeProvider?: BarcodeProvider;
  readonly frameGrabber?: FrameGrabber;
  readonly receiving?: ReceivingHandlers;
  readonly api?: ApiClient;
}

function renderSheet({
  role = "Office",
  features = { stockCapture: true },
  barcodeProvider = decodesNothing,
  frameGrabber = shutterTakes(),
  receiving,
  api = createFakeApiClient(),
}: RenderOptions = {}): void {
  render(
    <ApiProvider client={api}>
      <AuthProvider client={createStubAuthClient({ role, features })}>
        <MemoryRouter initialEntries={["/dashboard"]}>
          <Routes>
            <Route
              path="/dashboard"
              element={
                <ScanSheet
                  open
                  onClose={vi.fn()}
                  barcodeProvider={barcodeProvider}
                  frameGrabber={frameGrabber}
                  {...(receiving === undefined ? {} : { receiving })}
                />
              }
            />
            <Route path="/inventory/:itemId" element={<p>The item page</p>} />
            <Route path="/stock-capture" element={<p>The delivery queue</p>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </ApiProvider>,
  );
}

/** The camera has to report itself working before the shutter arms. */
const cameraReady = async (): Promise<void> => {
  zxing.decodeFromConstraints.mockResolvedValue({ stop: vi.fn() });
  await waitFor(() => {
    expect(screen.getByRole("button", { name: /take a photo/iu })).toBeEnabled();
  });
};

const pressShutter = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await cameraReady();
  await user.click(screen.getByRole("button", { name: /take a photo/iu }));
};

describe("the scan sheet opens a camera", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("attaches the camera to the preview and supports laptop webcams", async () => {
    zxing.decodeFromConstraints.mockResolvedValue({ stop: vi.fn() });

    renderSheet();

    await waitFor(() => expect(zxing.decodeFromConstraints).toHaveBeenCalledOnce());

    const [constraints, preview] = zxing.decodeFromConstraints.mock.calls[0] as [
      MediaStreamConstraints,
      HTMLVideoElement,
    ];

    expect(preview).toBe(screen.getByLabelText("Camera preview"));
    expect(constraints).toEqual({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
    });
  });

  /*
   * A handheld scanner types like a keyboard, and the machines they are
   * plugged into are the ones least likely to have a camera. Hiding the code
   * box behind an icon there would leave that hardware with no way in.
   */
  it("offers the code box straight away when there is no camera", async () => {
    zxing.decodeFromConstraints.mockRejectedValue(new Error("no camera"));

    renderSheet();

    expect(await screen.findByLabelText(/item code or barcode/iu)).toBeInTheDocument();
    expect(screen.getByText(/no camera on this device/iu)).toBeInTheDocument();
  });
});

describe("what a photo leads to", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  /* The whole point of pressing the shutter: a code comes off the photo, the
   * catalogue knows it, and the person is looking at the item. */
  it("shows the item when the photo carries a code the catalogue knows", async () => {
    const user = userEvent.setup();
    renderSheet({ barcodeProvider: decodes(testItemDetail.barcode ?? "") });

    await pressShutter(user);

    expect(await screen.findByText(testItemDetail.name)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /open item page/iu })).toBeInTheDocument();
  });

  it("says so when the photo held no code at all", async () => {
    const user = userEvent.setup();
    renderSheet();

    await pressShutter(user);

    expect(await screen.findByText(/not recognised/iu)).toBeInTheDocument();
    expect(screen.getByText(/no barcode or QR code was found/iu)).toBeInTheDocument();
  });

  it("names a code the catalogue does not use", async () => {
    const user = userEvent.setup();
    renderSheet({
      barcodeProvider: decodes("NOT-IN-THE-CATALOGUE"),
      api: apiMatchingNothing(),
    });

    await pressShutter(user);

    expect(await screen.findByText(/NOT-IN-THE-CATALOGUE/u)).toBeInTheDocument();
  });
});

/*
 * Failure mode: every lookup failure was treated as "not recognised", so on a
 * bad signal the sheet offered to catalogue an item that already existed, and
 * Goods in filed the code as a brand-new line without a word.
 */
describe("when the catalogue cannot be asked", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("says it could not check, and does not offer to add a new item", async () => {
    const user = userEvent.setup();
    renderSheet({ barcodeProvider: decodes("5010000000011"), api: apiFailing(502) });

    await pressShutter(user);

    expect(await screen.findByText(/could not be reached/iu)).toBeInTheDocument();
    expect(screen.queryByText(/not recognised/iu)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add .* new item/iu })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("does not file the code as a new Goods in line", async () => {
    const user = userEvent.setup();
    const receiving: ReceivingHandlers = {
      onMatch: vi.fn(),
      onCode: vi.fn(),
      onPhotos: vi.fn(),
    };
    renderSheet({ barcodeProvider: decodes("5010000000011"), api: apiFailing(503), receiving });

    await pressShutter(user);

    expect(await screen.findByText(/could not reach stockcontrol/iu)).toBeInTheDocument();
    expect(receiving.onCode).not.toHaveBeenCalled();
    expect(receiving.onPhotos).not.toHaveBeenCalled();
  });
});

/*
 * The offer to add a new item is also the opt-in: photos are read on the
 * device, and saying yes is the only thing that sends one. These tests exist
 * so that "yes" cannot quietly become "on taking a photo".
 */
describe("offering to add it as a new item", () => {
  afterEach(() => {
    discardOfferedPhotos();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  /*
   * Reading a photograph with AI costs money, so the sheet must only ever move
   * photographs to the Goods in list, on this device. The press that sends them
   * is the list's, and says what it sends and where.
   */
  it("sends nothing, and takes the photographs to the Goods in list", async () => {
    const user = userEvent.setup();
    const requests: RecordedRequest[] = [];

    renderSheet({ api: createFakeApiClient({}, (request) => requests.push(request)) });

    await pressShutter(user);

    const add = await screen.findByRole("button", { name: /add to goods in/iu });
    expect(requests.filter((request) => request.method !== "GET")).toHaveLength(0);

    await user.click(add);

    expect(await screen.findByText("The delivery queue")).toBeInTheDocument();
    expect(takeCaptureHandoff()?.photos).toHaveLength(1);
    expect(requests.filter((request) => request.method !== "GET")).toHaveLength(0);
  });

  /*
   * The no-camera screen asks the same question, but must not answer it with
   * a camera: "Another angle" there has to open the file picker, or the only
   * way forward on a desktop is a button that does nothing.
   */
  it("offers the file picker, not a camera, on a device without one", async () => {
    const user = userEvent.setup();
    zxing.decodeFromConstraints.mockRejectedValue(new Error("no camera"));
    renderSheet();

    /* Wait for the camera to have given up: until it has, the input on screen
     * belongs to the viewfinder that is about to be replaced. */
    await screen.findByLabelText(/item code or barcode/iu);
    const input = document.querySelector('input[type="file"]');
    expect(input).not.toBeNull();
    await user.upload(
      input as HTMLInputElement,
      new File(["photo"], "item.jpg", { type: "image/jpeg" }),
    );

    const another = await screen.findByRole("button", { name: /another angle/iu });
    expect(another.querySelector('input[type="file"]')).not.toBeNull();
  });

  it("says that the photo stays on the device until Identify is pressed", async () => {
    const user = userEvent.setup();
    renderSheet();

    await pressShutter(user);

    expect(await screen.findByText(/nothing has left this device/iu)).toBeInTheDocument();
    expect(screen.queryByText(/identify with ai/iu)).not.toBeInTheDocument();
  });

  /*
   * The server refuses assisted capture to anyone without `manageStock`, so
   * offering it to an Engineer would be a button that only ever fails.
   */
  it("never offers it to a role the server would refuse", async () => {
    const user = userEvent.setup();
    renderSheet({ role: "Engineer" });

    await pressShutter(user);

    expect(await screen.findByText(/not recognised/iu)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add to goods in/iu })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /try again/iu })).toBeEnabled();
  });

  it("never offers it where the installation has the feature switched off", async () => {
    const user = userEvent.setup();
    renderSheet({ role: "Admin", features: { stockCapture: false } });

    await pressShutter(user);

    expect(await screen.findByText(/not recognised/iu)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add to goods in/iu })).not.toBeInTheDocument();
  });

  /* Extra angles are the one thing that reliably improves a recognition
   * result, so the moment to offer them is before the photos are sent. */
  it("takes another angle without losing the first shot", async () => {
    const user = userEvent.setup();
    renderSheet();

    await pressShutter(user);
    await user.click(await screen.findByRole("button", { name: /another angle/iu }));
    await user.click(screen.getByRole("button", { name: /take a photo/iu }));

    await user.click(await screen.findByRole("button", { name: /add to goods in/iu }));

    await screen.findByText("The delivery queue");
    expect(takeCaptureHandoff()?.photos).toHaveLength(2);
  });

  /*
   * The Goods in page shows these same photos from the very object URLs
   * created here. Revoking them on the way out — which the sheet does for
   * photos nobody kept — would blank its thumbnails.
   */
  it("leaves the previews alone once the photos belong to the list", async () => {
    const user = userEvent.setup();
    const created: string[] = [];
    const revoked: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      const url = `blob:photo-${String(created.length)}`;
      created.push(url);
      return url;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
      revoked.push(url);
    });

    renderSheet();

    await pressShutter(user);
    await user.click(await screen.findByRole("button", { name: /add to goods in/iu }));

    expect(created).toHaveLength(1);
    expect(revoked).not.toContain(created[0]);
  });
});

/*
 * On the Goods in page the camera is one step in a delivery of many items, so
 * it must not close after each. These pin the three things it hands on and that
 * it stays open to take the next.
 */
describe("the Goods in camera stays open", () => {
  const handlers = (): {
    readonly handlers: ReceivingHandlers;
    readonly onMatch: ReturnType<typeof vi.fn>;
    readonly onPhotos: ReturnType<typeof vi.fn>;
    readonly onCode: ReturnType<typeof vi.fn>;
  } => {
    const onMatch = vi.fn();
    const onPhotos = vi.fn();
    const onCode = vi.fn();
    return {
      handlers: {
        onMatch: (item) => onMatch(item),
        onPhotos: (photos) => onPhotos(photos),
        onCode: (code) => onCode(code),
      },
      onMatch,
      onPhotos,
      onCode,
    };
  };

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("hands over a photograph that held no code, and says so, without leaving", async () => {
    const user = userEvent.setup();
    const receiving = handlers();
    renderSheet({ receiving: receiving.handlers });

    await pressShutter(user);

    await waitFor(() => expect(receiving.onPhotos).toHaveBeenCalledTimes(1));
    expect(receiving.onPhotos.mock.calls[0]?.[0]).toHaveLength(1);
    expect(await screen.findByRole("status")).toHaveTextContent(/photo added/iu);
    expect(screen.queryByText(/not recognised/iu)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /take a photo/iu })).toBeEnabled();
  });

  it("keeps a code the catalogue does not know with the photograph it was read from", async () => {
    const user = userEvent.setup();
    const receiving = handlers();
    renderSheet({
      receiving: receiving.handlers,
      barcodeProvider: decodes("5012345678900"),
      api: apiMatchingNothing(),
    });

    await pressShutter(user);

    await waitFor(() => expect(receiving.onPhotos).toHaveBeenCalledTimes(1));
    const photos = receiving.onPhotos.mock.calls[0]?.[0] as readonly CapturedPhoto[];
    expect(photos[0]?.localCodes[0]?.value).toBe("5012345678900");
    expect(receiving.onMatch).not.toHaveBeenCalled();
  });

  it("hands over an item the catalogue knows, and carries on", async () => {
    const user = userEvent.setup();
    const receiving = handlers();
    renderSheet({ receiving: receiving.handlers, barcodeProvider: decodes("ITM-0001") });

    await pressShutter(user);

    await waitFor(() => expect(receiving.onMatch).toHaveBeenCalledTimes(1));
    expect(receiving.onMatch.mock.calls[0]?.[0]).toMatchObject({ id: testItemDetail.id });
    expect(screen.queryByText("The item page")).not.toBeInTheDocument();
    expect(await screen.findByRole("status")).toHaveTextContent(
      new RegExp(testItemDetail.name, "iu"),
    );
  });

  it("hands over a typed code that matched nothing, with no photograph", async () => {
    const user = userEvent.setup();
    zxing.decodeFromConstraints.mockRejectedValue(new Error("no camera"));
    const receiving = handlers();
    renderSheet({ receiving: receiving.handlers, api: apiMatchingNothing() });

    await user.type(await screen.findByLabelText(/item code or barcode/iu), "NOPE-1");
    await user.click(screen.getByRole("button", { name: /find item/iu }));

    await waitFor(() => expect(receiving.onCode).toHaveBeenCalledWith("NOPE-1"));
    expect(receiving.onPhotos).not.toHaveBeenCalled();
  });
});

describe("typing a code", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("opens the item page from the sheet when the person wants the whole record", async () => {
    const user = userEvent.setup();
    zxing.decodeFromConstraints.mockRejectedValue(new Error("no camera"));
    renderSheet();

    await user.type(await screen.findByLabelText(/item code or barcode/iu), "ITM-0001");
    await user.click(screen.getByRole("button", { name: /find item/iu }));
    await user.click(await screen.findByRole("button", { name: /open item page/iu }));

    expect(await screen.findByText("The item page")).toBeInTheDocument();
  });
});

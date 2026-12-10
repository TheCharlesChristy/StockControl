import type {
  AuthenticatedSession,
  MapLocationInput,
  SaveMapRequest,
} from "@stockcontrol/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { StockControlProviders } from "../app/App";
import type { AuthClient, SessionOutcome, SignInCredentials } from "../auth/auth-types";
import {
  createFakeApiClient,
  testAisleId,
  testAreaId,
  testItemDetail,
  testMapId,
  testMap,
  testPolygonLocation,
  testRectangleLocation,
  type RecordedRequest,
} from "../test/fake-api";
import { mockCanvasLayout, runFramesSynchronously } from "../test/layout";
import { setDesktopViewport } from "../test/setup";
import { LocationsPage } from "./LocationsPage";

/*
 * The canvas is 800x600 for every element, and the map is framed to the shapes
 * on it rather than to the whole blank sheet, so where a point of the map lands
 * on screen is read from the live transform instead of assumed.
 */
const CANVAS = { width: 800, height: 600 };

const worldTransform = (): string =>
  document.querySelector("svg > g")?.getAttribute("transform") ?? "";

const scaleFromTransform = (transform: string): number =>
  Number(/scale\(([-\d.]+)\)/u.exec(transform)?.[1] ?? "0");

function readTranslate(transform: string): readonly [number, number] {
  const match = /translate\(([-\d.]+) ([-\d.]+)\)/u.exec(transform);
  return [Number(match?.[1] ?? "0"), Number(match?.[2] ?? "0")];
}

/** Client coordinates for a normalized point on the map, as the map is framed now. */
const at = (x: number, y: number): { clientX: number; clientY: number } => {
  const transform = worldTransform();
  const scale = scaleFromTransform(transform);
  const [offsetX, offsetY] = readTranslate(transform);
  return { clientX: offsetX + x * 100 * scale, clientY: offsetY + y * 100 * scale };
};

const session: AuthenticatedSession = {
  user: {
    id: "user-admin",
    username: "admin",
    email: "admin@example.com",
    displayName: "Sam Field",
    role: "Admin",
    profilePhotoUrl: null,
    mustChangePassword: false,
  },
  issuedAt: "2026-07-30T09:00:00.000Z",
  expiresAt: "2026-07-30T21:00:00.000Z",
};

class StubAuthClient implements AuthClient {
  public constructor(private readonly role: "Admin" | "Engineer" = "Admin") {}

  public getSession(signal: AbortSignal): Promise<SessionOutcome | null> {
    signal.throwIfAborted();
    return Promise.resolve({ session: this.signedIn(), features: { stockCapture: false } });
  }

  private signedIn(): AuthenticatedSession {
    return { ...session, user: { ...session.user, role: this.role } };
  }

  public signIn(credentials: SignInCredentials): Promise<SessionOutcome> {
    void credentials;
    return Promise.resolve({ session: this.signedIn(), features: { stockCapture: false } });
  }

  public signOut(): Promise<void> {
    return Promise.resolve();
  }
}

interface Harness {
  readonly requests: readonly RecordedRequest[];
  readonly canvas: SVGSVGElement;
}

async function renderMap(
  overrides: Readonly<Record<string, unknown>> = {},
  role: "Admin" | "Engineer" = "Admin",
  route = "/locations",
): Promise<Harness> {
  const requests: RecordedRequest[] = [];
  const api = createFakeApiClient(overrides, (request) => {
    requests.push(request);
  });

  render(
    <StockControlProviders authClient={new StubAuthClient(role)} apiClient={api}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/locations" element={<LocationsPage />} />
        </Routes>
      </MemoryRouter>
    </StockControlProviders>,
  );

  const canvas = await screen.findByRole("application", { name: /Main warehouse map/u });
  /* Framing happens in an effect; tests that read the transform need it settled. */
  await waitFor(() => {
    expect(scaleFromTransform(worldTransform())).toBeGreaterThan(1);
  });
  return { requests, canvas: canvas as unknown as SVGSVGElement };
}

/** The editor is behind the pencil, so most tests start by turning it on. */
async function renderEditor(overrides: Readonly<Record<string, unknown>> = {}): Promise<Harness> {
  const harness = await renderMap(overrides);
  await userEvent.click(screen.getByRole("button", { name: "Edit the map" }));
  return harness;
}

const saved = (requests: readonly RecordedRequest[]): readonly MapLocationInput[] => {
  const put = requests.filter(
    (request) => request.method === "PUT" && request.path === `/maps/${testMapId}`,
  );
  return (put.at(-1)?.body as SaveMapRequest | undefined)?.locations ?? [];
};

const shapeFor = (id: string): SVGGraphicsElement => {
  const element = document.querySelector(`[data-location-id="${id}"]`);
  if (element === null) throw new Error(`No shape rendered for ${id}`);
  return element as SVGGraphicsElement;
};

const drag = (
  canvas: SVGSVGElement,
  from: { clientX: number; clientY: number },
  through: readonly { clientX: number; clientY: number }[],
  options: Record<string, unknown> = {},
  /* Where the press lands. A real browser targets the shape; only moves bubble. */
  target: Element = canvas,
): void => {
  fireEvent.pointerDown(target, { pointerId: 1, button: 0, buttons: 1, ...from, ...options });
  for (const point of through)
    fireEvent.pointerMove(canvas, { pointerId: 1, buttons: 1, ...point, ...options });
  const last = through.at(-1) ?? from;
  fireEvent.pointerUp(canvas, { pointerId: 1, button: 0, buttons: 0, ...last, ...options });
};

/** A press and release in the same place, which is how a finger taps a shape. */
const tap = (canvas: SVGSVGElement, target: Element): void => {
  drag(canvas, { clientX: 400, clientY: 300 }, [], {}, target);
};

const flush = (): Promise<void> =>
  act(async () => {
    await Promise.resolve();
  });

beforeEach(() => {
  mockCanvasLayout(CANVAS);
  runFramesSynchronously();
});

describe("looking at the map", () => {
  it("opens a card for a place when it is tapped", async () => {
    const { canvas } = await renderMap();

    tap(canvas, shapeFor(testAreaId));

    const card = await screen.findByRole("region", { name: "Aisle A details" });
    expect(within(card).getByText("MAIN-A")).toBeInTheDocument();
    expect(within(card).getByText("In stock")).toBeInTheDocument();
    expect(within(card).getByText(/M6 × 30 mm zinc-plated hex bolt/u)).toBeInTheDocument();
  });

  it("closes the card when the empty ground is tapped", async () => {
    const { canvas } = await renderMap();

    tap(canvas, shapeFor(testAreaId));
    await screen.findByRole("region", { name: "Aisle A details" });
    tap(canvas, canvas);

    expect(screen.queryByRole("region", { name: "Aisle A details" })).not.toBeInTheDocument();
  });

  it("pans on a drag instead of selecting what the finger started on", async () => {
    /*
     * Starting a drag on a shape used to be how you moved it; in a map you look
     * at, the same gesture is how you move around, and must not open a card.
     */
    const { canvas } = await renderMap();

    const before = readTranslate(worldTransform());
    drag(
      canvas,
      { clientX: 400, clientY: 300 },
      [{ clientX: 460, clientY: 340 }],
      {},
      shapeFor(testAreaId),
    );
    const after = readTranslate(worldTransform());

    expect(after[0]).toBeCloseTo(before[0] + 60, 6);
    expect(after[1]).toBeCloseTo(before[1] + 40, 6);
    expect(screen.queryByRole("region", { name: "Aisle A details" })).not.toBeInTheDocument();
  });

  it("does not move a shape when it is dragged outside edit mode", async () => {
    const { requests, canvas } = await renderMap();

    const before = shapeFor(testAreaId).getAttribute("x");
    drag(canvas, at(0.2, 0.15), [at(0.3, 0.25)], {}, shapeFor(testAreaId));

    expect(shapeFor(testAreaId).getAttribute("x")).toBe(before);
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(requests.some((request) => request.method === "PUT")).toBe(false);
  });

  it("zooms towards the cursor and leaves the point under it in place", async () => {
    const { canvas } = await renderMap();
    const container = canvas.parentElement;
    if (container === null) throw new Error("canvas has no container");

    const before = worldTransform();
    fireEvent.wheel(container, { deltaY: -200, ctrlKey: true, clientX: 300, clientY: 200 });
    const after = worldTransform();

    expect(scaleFromTransform(after)).toBeGreaterThan(scaleFromTransform(before));
    /* The map point under (300, 200) must not have moved. */
    const mapPointBefore = (300 - readTranslate(before)[0]) / scaleFromTransform(before);
    const mapPointAfter = (300 - readTranslate(after)[0]) / scaleFromTransform(after);
    expect(mapPointAfter).toBeCloseTo(mapPointBefore, 6);
  });

  it("zooms on a plain wheel too, as a map does", async () => {
    const { canvas } = await renderMap();
    const container = canvas.parentElement;
    if (container === null) throw new Error("canvas has no container");

    const before = scaleFromTransform(worldTransform());
    fireEvent.wheel(container, { deltaY: -120, clientX: 300, clientY: 200 });

    expect(scaleFromTransform(worldTransform())).toBeGreaterThan(before);
  });

  it("zooms with the buttons and returns to everything", async () => {
    await renderMap();

    /*
     * The map frames itself in an effect after the canvas first appears, so on a
     * slow machine the transform can still be the unframed one when the canvas is
     * found. Asking for everything first makes "home" a settled value.
     */
    await userEvent.click(screen.getByRole("button", { name: "Show everything" }));
    const home = scaleFromTransform(worldTransform());
    await userEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    const closer = scaleFromTransform(worldTransform());
    expect(closer).toBeGreaterThan(home);

    await userEvent.click(screen.getByRole("button", { name: "Show everything" }));
    expect(scaleFromTransform(worldTransform())).toBeCloseTo(home, 6);
  });

  it("does not render stock contents on the map and keeps map text unselectable", async () => {
    const { canvas } = await renderMap();

    expect(canvas.style.userSelect).toBe("none");
    expect(screen.queryByText(/M6 × 30 mm zinc-plated hex bolt/u)).not.toBeInTheDocument();
  });

  it("offers no editing to someone who may not manage locations", async () => {
    await renderMap({}, "Engineer");

    expect(screen.queryByRole("button", { name: "Edit the map" })).not.toBeInTheDocument();
    tap(
      screen.getByRole("application", { name: /Main warehouse map/u }) as unknown as SVGSVGElement,
      shapeFor(testAreaId),
    );
    const card = await screen.findByRole("region", { name: "Aisle A details" });
    expect(within(card).queryByRole("button", { name: "Rename" })).not.toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Archive" })).not.toBeInTheDocument();
  });
});

describe("the phone layout", () => {
  it("opens a bottom sheet that expands on request", async () => {
    setDesktopViewport(false);
    const { canvas } = await renderMap();

    tap(canvas, shapeFor(testAreaId));
    await screen.findByRole("region", { name: "Aisle A details" });
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));

    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
});

describe("finding things", () => {
  it("waits for typing to settle before asking the server", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { requests } = await renderMap();
      const field = screen.getByRole("textbox", { name: "Search locations and items" });

      await userEvent.type(field, "aisle");
      await vi.advanceTimersByTimeAsync(400);

      await waitFor(() => {
        expect(requests.filter((request) => request.path === "/locations/search")).toHaveLength(1);
      });
      expect(await screen.findByRole("list", { name: "Matching locations" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens the card for a place picked from the results", async () => {
    await renderMap();

    await userEvent.type(
      screen.getByRole("textbox", { name: "Search locations and items" }),
      "aisle",
    );
    const found = await screen.findByRole(
      "list",
      { name: "Matching locations" },
      { timeout: 3000 },
    );
    await userEvent.click(within(found).getByRole("button", { name: /Aisle A/u }));

    expect(await screen.findByRole("region", { name: "Aisle A details" })).toBeInTheDocument();
  });

  /*
   * The header search sends people here with the place they picked, so the map
   * opens already looking for it instead of leaving them to type it again.
   */
  it("opens already searching for the place named in the address", async () => {
    await renderMap({}, "Admin", "/locations?find=Aisle");

    expect(screen.getByRole("textbox", { name: "Search locations and items" })).toHaveValue(
      "Aisle",
    );
    expect(
      await screen.findByRole("list", { name: "Matching locations" }, { timeout: 3000 }),
    ).toBeInTheDocument();
  });

  it("shows how many of an item each place holds and dims the rest", async () => {
    await renderMap({
      "/items/item-1": {
        item: {
          ...testItemDetail,
          balances: [
            {
              locationId: testAreaId,
              locationCode: "MAIN-A",
              locationName: "Aisle A",
              kind: "Store",
              quantity: "400.000",
            },
          ],
        },
      },
    });

    await userEvent.type(
      screen.getByRole("textbox", { name: "Search locations and items" }),
      "bolt",
    );
    const results = await screen.findByRole("list", { name: "Matching items" });
    await userEvent.click(within(results).getByRole("button", { name: /hex bolt/u }));

    const badges = await screen.findAllByTestId("quantity-badge");
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent("400");
    expect(screen.getByTitle("Stop showing this item")).toBeInTheDocument();

    await userEvent.click(screen.getByTitle("Stop showing this item"));
    expect(screen.queryByTestId("quantity-badge")).not.toBeInTheDocument();
  });
});

describe("drawing and moving in edit mode", () => {
  /*
   * The regression test for the original bug: the canvas is not square, and the
   * old editor measured pointer positions across the element box while the SVG
   * letterboxed its coordinate system, so shapes landed away from the cursor.
   */
  it("draws a rectangle where the pointer went on a non-square canvas", async () => {
    const { requests, canvas } = await renderEditor();

    await userEvent.click(screen.getByRole("button", { name: "Draw rectangle" }));
    drag(canvas, at(0.2, 0.7), [at(0.4, 0.8), at(0.5, 0.9)], { altKey: true });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(saved(requests)).toHaveLength(3);
    });
    const drawn = saved(requests)[2]?.geometry;
    expect(drawn?.kind).toBe("Rectangle");
    if (drawn?.kind !== "Rectangle") throw new Error("expected a rectangle");
    expect(drawn.x).toBeCloseTo(0.2, 2);
    expect(drawn.y).toBeCloseTo(0.7, 2);
    expect(drawn.width).toBeCloseTo(0.3, 2);
    expect(drawn.height).toBeCloseTo(0.2, 2);
  });

  it("asks for a name as soon as a shape is drawn", async () => {
    const { canvas } = await renderEditor();

    await userEvent.click(screen.getByRole("button", { name: "Draw rectangle" }));
    drag(canvas, at(0.2, 0.7), [at(0.5, 0.9)], { altKey: true });

    const card = await screen.findByRole("region", { name: "New location details" });
    expect(within(card).getByLabelText("Name")).toHaveFocus();
  });

  it("snaps to the grid unless Alt is held", async () => {
    const { requests, canvas } = await renderEditor();

    await userEvent.click(screen.getByRole("button", { name: "Draw rectangle" }));
    drag(canvas, at(0.213, 0.707), [at(0.487, 0.864)]);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(saved(requests)).toHaveLength(3);
    });
    const drawn = saved(requests)[2]?.geometry;
    if (drawn?.kind !== "Rectangle") throw new Error("expected a rectangle");
    expect(drawn.x * 100).toBeCloseTo(Math.round(drawn.x * 100), 6);
    expect(drawn.y * 100).toBeCloseTo(Math.round(drawn.y * 100), 6);
  });

  it("moves the shape live and commits once when the pointer is released", async () => {
    const { requests, canvas } = await renderEditor();

    const before = shapeFor(testAreaId).getAttribute("x");
    drag(
      canvas,
      at(0.2, 0.15),
      [at(0.3, 0.25), at(0.4, 0.35)],
      { altKey: true },
      shapeFor(testAreaId),
    );
    const after = shapeFor(testAreaId).getAttribute("x");

    expect(Number(after)).toBeGreaterThan(Number(before));

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saved(requests)).toHaveLength(2);
    });
    const moved = saved(requests).find((location) => location.id === testAreaId)?.geometry;
    if (moved?.kind !== "Rectangle") throw new Error("expected a rectangle");
    expect(moved.x).toBeCloseTo(0.3, 2);
    expect(moved.y).toBeCloseTo(0.3, 2);
  });

  it("puts a moved shape back when the changes are reverted", async () => {
    const { canvas } = await renderEditor();

    const before = shapeFor(testAreaId).getAttribute("x");
    drag(canvas, at(0.2, 0.15), [at(0.4, 0.35)], { altKey: true }, shapeFor(testAreaId));
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Revert" }));

    expect(shapeFor(testAreaId).getAttribute("x")).toBe(before);
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("stops following the pointer after the gesture is cancelled", async () => {
    /*
     * The old editor kept its drag record in a ref that nothing cleared when the
     * pointer went away, so the shape resumed moving on the next stray event.
     */
    const { canvas } = await renderEditor();

    fireEvent.pointerDown(shapeFor(testAreaId), {
      pointerId: 1,
      button: 0,
      buttons: 1,
      ...at(0.2, 0.15),
    });
    fireEvent.pointerMove(canvas, { pointerId: 1, buttons: 1, ...at(0.3, 0.25) });
    fireEvent.pointerCancel(canvas, { pointerId: 1 });
    const settled = shapeFor(testAreaId).getAttribute("x");
    fireEvent.pointerMove(canvas, { pointerId: 1, buttons: 0, ...at(0.8, 0.8) });

    expect(shapeFor(testAreaId).getAttribute("x")).toBe(settled);
  });

  it("previews a polygon while drawing and commits it on Enter", async () => {
    const { requests, canvas } = await renderEditor();

    await userEvent.click(screen.getByRole("button", { name: "Draw polygon" }));
    for (const point of [at(0.2, 0.7), at(0.4, 0.7), at(0.3, 0.9)])
      fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, ...point });

    expect(screen.getByTestId("draw-preview")).toBeInTheDocument();

    fireEvent.keyDown(canvas, { key: "Enter" });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(saved(requests)).toHaveLength(3);
    });
    expect(saved(requests)[2]?.geometry.kind).toBe("Polygon");
  });

  it("abandons a polygon outline on Escape", async () => {
    const { canvas } = await renderEditor();

    await userEvent.click(screen.getByRole("button", { name: "Draw polygon" }));
    fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, ...at(0.2, 0.7) });
    expect(screen.getByTestId("draw-preview")).toBeInTheDocument();

    fireEvent.keyDown(canvas, { key: "Escape" });
    expect(screen.queryByTestId("draw-preview")).not.toBeInTheDocument();
  });

  it("removes the selected shape with the Delete key", async () => {
    const { requests, canvas } = await renderEditor();

    tap(canvas, shapeFor(testAreaId));
    fireEvent.keyDown(canvas, { key: "Delete" });

    expect(document.querySelector(`[data-location-id="${testAreaId}"]`)).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saved(requests)).toHaveLength(1);
    });
    expect(saved(requests)[0]?.id).toBe(testAisleId);
  });

  it("paints shapes in z-order so Raise and Lower are visible", async () => {
    const { canvas } = await renderEditor();

    const order = (): readonly (string | null)[] =>
      [...document.querySelectorAll("[data-location-id]")].map((node) =>
        node.getAttribute("data-location-id"),
      );
    expect(order()).toEqual([testAreaId, testAisleId]);

    tap(canvas, shapeFor(testAreaId));
    await userEvent.click(await screen.findByRole("button", { name: "More options" }));
    await userEvent.click(await screen.findByRole("button", { name: "Raise" }));

    expect(order()).toEqual([testAisleId, testAreaId]);
  });

  it("shows rule violations and blocks saving until areas are fixed", async () => {
    const invalidMap = {
      ...testMap,
      locations: [
        {
          ...testRectangleLocation,
          geometry: { kind: "Rectangle" as const, x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
        },
        {
          ...testPolygonLocation,
          geometry: { kind: "Rectangle" as const, x: 0.3, y: 0.3, width: 0.3, height: 0.3 },
          derivedParentId: null,
          depth: 0,
          path: "Aisle B",
        },
      ],
    };
    const { requests, canvas } = await renderEditor({ [`/maps/${testMapId}`]: invalidMap });

    expect(await screen.findByText("1 map rule violation")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Expand map rule violations" }));
    expect(await screen.findByText(/partially overlaps/u)).toBeInTheDocument();

    /* The bar only appears once something has changed. */
    drag(canvas, at(0.15, 0.15), [at(0.16, 0.16)], { altKey: true }, shapeFor(testAreaId));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Cannot save with rule violations")).toBeInTheDocument();
    expect(saved(requests)).toHaveLength(0);
  });
});

describe("changes made from the card", () => {
  it("renames a place and saves it straight away", async () => {
    const { requests, canvas } = await renderEditor();

    tap(canvas, shapeFor(testAreaId));
    const card = await screen.findByRole("region", { name: "Aisle A details" });
    await userEvent.click(within(card).getByRole("button", { name: "Rename" }));
    const field = within(card).getByLabelText("Name");
    await userEvent.clear(field);
    await userEvent.type(field, "Aisle Z");
    await userEvent.click(within(card).getByRole("button", { name: "Save name" }));

    await waitFor(() => {
      expect(saved(requests).find((location) => location.id === testAreaId)?.name).toBe("Aisle Z");
    });
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("archives a place and saves it straight away", async () => {
    const { requests, canvas } = await renderEditor();

    tap(canvas, shapeFor(testAreaId));
    await userEvent.click(await screen.findByRole("button", { name: "Archive" }));

    await waitFor(() => {
      expect(saved(requests).find((location) => location.id === testAreaId)?.status).toBe(
        "Archived",
      );
    });
  });
});

describe("adding by name", () => {
  it("adds a place inside the selected one without drawing anything", async () => {
    const { requests, canvas } = await renderEditor();

    tap(canvas, shapeFor(testAreaId));
    await userEvent.click(screen.getByRole("button", { name: "Add by name" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a location" });
    await userEvent.type(within(dialog).getByLabelText("Name"), "Shelf");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add location" }));

    await waitFor(() => {
      expect(saved(requests)).toHaveLength(3);
    });
    const added = saved(requests).find((location) => location.name === "Shelf");
    if (added?.geometry.kind !== "Rectangle") throw new Error("expected a rectangle");
    /* Aisle A is x 0.1–0.4, y 0.1–0.3: the new shelf has to sit inside it. */
    expect(added.geometry.x).toBeGreaterThanOrEqual(0.1);
    expect(added.geometry.x + added.geometry.width).toBeLessThanOrEqual(0.4);
    expect(added.geometry.y).toBeGreaterThanOrEqual(0.1);
    expect(added.geometry.y + added.geometry.height).toBeLessThanOrEqual(0.3);
    /* The server makes the code, so none is sent. */
    expect(added.code).toBeUndefined();
    expect(await screen.findByText(/added inside Aisle A and saved/u)).toBeInTheDocument();
  });

  it("numbers several at once", async () => {
    const { requests, canvas } = await renderEditor();

    tap(canvas, shapeFor(testAreaId));
    await userEvent.click(screen.getByRole("button", { name: "Add by name" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a location" });
    await userEvent.type(within(dialog).getByLabelText("Name"), "Bin");
    await userEvent.click(within(dialog).getByRole("button", { name: "More" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "More" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Add 3 locations" }));

    await waitFor(() => {
      expect(saved(requests)).toHaveLength(5);
    });
    expect(saved(requests).map((location) => location.name)).toEqual(
      expect.arrayContaining(["Bin 1", "Bin 2", "Bin 3"]),
    );
  });

  it("says so when there is no room, and saves nothing", async () => {
    const cramped = {
      ...testMap,
      locations: [
        {
          ...testRectangleLocation,
          geometry: { kind: "Rectangle" as const, x: 0.1, y: 0.1, width: 0.04, height: 0.03 },
        },
      ],
    };
    const { requests, canvas } = await renderEditor({ [`/maps/${testMapId}`]: cramped });

    tap(canvas, shapeFor(testAreaId));
    await userEvent.click(screen.getByRole("button", { name: "Add by name" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a location" });
    await userEvent.type(within(dialog).getByLabelText("Name"), "Shelf");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add location" }));

    expect(await screen.findByText(/no room left inside Aisle A/u)).toBeInTheDocument();
    expect(requests.some((request) => request.method === "PUT")).toBe(false);
  });
});

describe("having no map yet", () => {
  it("offers to create the first one, needing only a name", async () => {
    const requests: RecordedRequest[] = [];
    const api = createFakeApiClient({ "/maps": [] }, (request) => {
      requests.push(request);
    });
    render(
      <StockControlProviders authClient={new StubAuthClient()} apiClient={api}>
        <MemoryRouter initialEntries={["/locations"]}>
          <Routes>
            <Route path="/locations" element={<LocationsPage />} />
          </Routes>
        </MemoryRouter>
      </StockControlProviders>,
    );

    expect(await screen.findByText("No map yet")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create a map" }));
    const dialog = await screen.findByRole("dialog", { name: "Create a map" });
    await userEvent.type(within(dialog).getByLabelText("Map name"), "Main stockroom");
    expect(within(dialog).getByText(/MAP-MAIN-STOCKROOM/u)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Create map" }));

    await waitFor(() => {
      expect(requests.find((request) => request.method === "POST")?.body).toEqual({
        code: "MAP-MAIN-STOCKROOM",
        name: "Main stockroom",
      });
    });
    await flush();
  });
});

describe("while the map is on its way", () => {
  function renderWith(
    api: ReturnType<typeof createFakeApiClient>,
    role: "Admin" | "Engineer" = "Engineer",
  ): void {
    render(
      <StockControlProviders authClient={new StubAuthClient(role)} apiClient={api}>
        <MemoryRouter initialEntries={["/locations"]}>
          <Routes>
            <Route path="/locations" element={<LocationsPage />} />
          </Routes>
        </MemoryRouter>
      </StockControlProviders>,
    );
  }

  /*
   * A slow connection once showed "The map could not be loaded" for as long as
   * the map itself took to arrive, because the request for it was first made
   * before the list of maps had said which one to ask for. The page must say it
   * is loading until it has actually failed.
   */
  it("says it is loading, never that it failed, until the map arrives", async () => {
    const api = createFakeApiClient();
    let release: (map: Awaited<ReturnType<typeof api.getMap>>) => void = () => undefined;
    const getMap = vi.spyOn(api, "getMap").mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    renderWith(api);

    expect(await screen.findByRole("status")).toHaveTextContent("Loading the map");
    await waitFor(() => {
      expect(getMap).toHaveBeenCalled();
    });
    await flush();
    expect(screen.queryByText("The map could not be loaded")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading the map");

    await act(async () => {
      release(testMap);
      await Promise.resolve();
    });
    expect(await screen.findByRole("application", { name: /Main warehouse map/u })).toBeVisible();
  });

  it("says plainly that it failed, and loads again when asked to try again", async () => {
    const api = createFakeApiClient();
    const getMap = vi.spyOn(api, "getMap").mockRejectedValueOnce(new Error("offline"));
    renderWith(api);

    expect(await screen.findByText("The map could not be loaded")).toBeInTheDocument();
    expect(screen.getByText(/Nothing has been changed/u)).toBeInTheDocument();

    getMap.mockResolvedValue(testMap);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("application", { name: /Main warehouse map/u })).toBeVisible();
    expect(screen.queryByText("The map could not be loaded")).not.toBeInTheDocument();
  });

  it("tells someone who cannot create maps who to ask, rather than showing nothing", async () => {
    renderWith(createFakeApiClient({ "/maps": [] }), "Engineer");

    expect(await screen.findByText("No map yet")).toBeInTheDocument();
    expect(screen.getByText(/Ask an Office or Admin user to create one/u)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create a map" })).not.toBeInTheDocument();
  });
});

import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  RecognitionQueueRowView,
  RecognitionSessionStatus,
  StockCaptureBatchView,
} from "@stockcontrol/contracts";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { howLongAgo, ReviewQueue } from "./ReviewQueue";

const session = (
  id: string,
  status: RecognitionSessionStatus,
  over: Partial<RecognitionQueueRowView> = {},
): RecognitionQueueRowView => ({
  id,
  status,
  photoCount: 2,
  createdAt: new Date().toISOString(),
  expiresAt: "2026-08-10T15:00:00.000Z",
  committedItemId: null,
  failureCode: null,
  thumbnailUrl: null,
  bestGuess: null,
  problem: null,
  ...over,
});

const batchOf = (...sessions: readonly RecognitionQueueRowView[]): StockCaptureBatchView => ({
  id: "batch-1",
  status: "Open",
  defaultLocationId: null,
  createdAt: "2026-08-10T09:00:00.000Z",
  closedAt: null,
  sessions,
  committedEntryCount: 0,
});

interface Handlers {
  readonly onScan?: () => void;
  readonly onOpenSession?: (session: RecognitionQueueRowView) => void;
  readonly onPhotographAgain?: (session: RecognitionQueueRowView) => void;
  readonly onRemoveSession?: (session: RecognitionQueueRowView) => void;
}

function renderQueue(batch: StockCaptureBatchView, handlers: Handlers = {}): void {
  render(
    <MemoryRouter>
      <ReviewQueue
        batch={batch}
        locations={[]}
        defaultLocationId=""
        notice={null}
        error={null}
        onDefaultLocationChange={vi.fn()}
        onDismissNotice={vi.fn()}
        onScan={handlers.onScan ?? vi.fn()}
        onOpenSession={handlers.onOpenSession ?? vi.fn()}
        onPhotographAgain={handlers.onPhotographAgain ?? vi.fn()}
        onRemoveSession={handlers.onRemoveSession ?? vi.fn()}
      />
    </MemoryRouter>,
  );
}

describe("the review queue", () => {
  /*
   * Grouped by what it wants from the reader, not by status: "Enriching" and
   * "Fusing" are the same fact to them — not ready yet — while one row wants
   * them now. A flat list made the reader work that out for themselves.
   */
  it("separates what is waiting for you from what is still working", () => {
    renderQueue(batchOf(session("a", "ReviewReady"), session("b", "Fusing")));

    const waiting = screen.getByRole("region", { name: /waiting for you/iu });
    expect(within(waiting).getByRole("button", { name: "Review" })).toBeEnabled();

    const working = screen.getByRole("region", { name: /still being read/iu });
    expect(within(working).getByText(/preparing suggestions/iu)).toBeInTheDocument();
  });

  it("puts what could not be read where it can be acted on", () => {
    renderQueue(batchOf(session("a", "Failed")));

    const stuck = screen.getByRole("region", { name: /could not be read/iu });
    expect(within(stuck).getByRole("button", { name: "Remove" })).toBeEnabled();
  });

  /* Managing a queue means being able to clear something out of it without
   * opening it first to find out you cannot. */
  it("removes an item without opening it", async () => {
    const user = userEvent.setup();
    const onRemoveSession = vi.fn();
    renderQueue(batchOf(session("a", "ReviewReady")), { onRemoveSession });

    await user.click(screen.getByRole("button", { name: "Remove" }));

    expect(onRemoveSession).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
  });

  it("leaves a committed session out of the queue entirely", () => {
    renderQueue(batchOf(session("a", "Committed", { committedItemId: "item-1" })));

    expect(screen.getByText(/nothing is waiting/iu)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /waiting for you/iu })).not.toBeInTheDocument();
  });

  /*
   * Four waiting items that all said "2 photos, 5 minutes ago" were the
   * reason this page was redesigned: the reader had to open each one to learn
   * which was which.
   */
  it("says what each waiting item looks like, in words", () => {
    renderQueue(
      batchOf(
        session("a", "ReviewReady", {
          thumbnailUrl: "/api/v1/stock-capture/sessions/a/images/i1",
          bestGuess: { name: "22 mm compression elbow", confidence: "Strong", inCatalogue: true },
        }),
        session("b", "ReviewReady", {
          bestGuess: { name: "Brass ball valve", confidence: null, inCatalogue: false },
        }),
      ),
    );

    expect(screen.getByText("22 mm compression elbow")).toBeInTheDocument();
    expect(screen.getByText(/strong match, already in your catalogue/iu)).toBeInTheDocument();
    expect(screen.getByText(/suggested, not in your catalogue yet/iu)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /first photo of this item/iu })).toHaveAttribute(
      "src",
      "/api/v1/stock-capture/sessions/a/images/i1",
    );
  });

  it("falls back to the camera icon when a photo cannot be loaded", () => {
    renderQueue(
      batchOf(
        session("a", "ReviewReady", {
          thumbnailUrl: "/api/v1/stock-capture/sessions/a/images/gone",
          bestGuess: { name: "22 mm elbow", confidence: "Strong", inCatalogue: true },
        }),
      ),
    );

    fireEvent.error(screen.getByRole("img", { name: /first photo of this item/iu }));

    expect(
      screen.queryByRole("img", { name: /first photo of this item/iu }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("22 mm elbow")).toBeInTheDocument();
  });

  /* The reason is the reading stage's own plain-English note, so a person can
   * tell "the limit was reached" from "it could not tell" before opening it. */
  it("gives the reason when nothing could be suggested", () => {
    renderQueue(
      batchOf(
        session("a", "ReviewReady", {
          problem: "This month's AI spending limit has been reached.",
        }),
      ),
    );

    expect(screen.getByText("Nothing recognised")).toBeInTheDocument();
    expect(screen.getByText(/spending limit has been reached/iu)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review" })).toBeEnabled();
  });

  it("offers to photograph a stuck item again as well as remove it", async () => {
    const user = userEvent.setup();
    const onPhotographAgain = vi.fn();
    renderQueue(batchOf(session("a", "Failed")), { onPhotographAgain });

    await user.click(screen.getByRole("button", { name: "Photograph again" }));

    expect(onPhotographAgain).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
  });

  it("does not offer Review on something that is still being read", () => {
    renderQueue(batchOf(session("a", "ProcessingImages")));

    const working = screen.getByRole("region", { name: /still being read/iu });
    expect(within(working).getByText(/reading photos/iu)).toBeInTheDocument();
    expect(within(working).queryByRole("button", { name: "Review" })).not.toBeInTheDocument();
  });

  /*
   * "Finish this delivery" only flipped a status and blocked itself while
   * anything was queued. It must not come back as a button nobody can explain.
   */
  it("has no delivery to finish", () => {
    renderQueue(batchOf(session("a", "ReviewReady")));

    expect(screen.queryByRole("button", { name: /finish/iu })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/receiving into/iu)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Transactions" })).toHaveAttribute(
      "href",
      "/transactions",
    );
  });

  it("explains an empty queue rather than showing an empty list", async () => {
    const user = userEvent.setup();
    const onScan = vi.fn();
    renderQueue(batchOf(), { onScan });

    expect(screen.getByText(/nothing is waiting/iu)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /photograph an item/iu }));

    expect(onScan).toHaveBeenCalledOnce();
  });
});

/* Which item is stuck is the question this page answers, and a timestamp makes
 * the reader do that arithmetic themselves. */
describe("howLongAgo", () => {
  const now = new Date("2026-08-16T12:00:00.000Z").getTime();
  const ago = (minutes: number): string => new Date(now - minutes * 60_000).toISOString();

  it("says just now for the last minute", () => {
    expect(howLongAgo(ago(0), now)).toBe("just now");
  });

  it("counts minutes, then hours, then days", () => {
    expect(howLongAgo(ago(1), now)).toBe("1 minute ago");
    expect(howLongAgo(ago(45), now)).toBe("45 minutes ago");
    expect(howLongAgo(ago(60), now)).toBe("1 hour ago");
    expect(howLongAgo(ago(60 * 5), now)).toBe("5 hours ago");
    expect(howLongAgo(ago(60 * 24), now)).toBe("yesterday");
    expect(howLongAgo(ago(60 * 24 * 3), now)).toBe("3 days ago");
  });
});

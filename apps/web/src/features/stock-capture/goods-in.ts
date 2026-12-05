import type {
  RecognitionQueueRowView,
  RecognitionSessionStatus,
  RecognitionSessionView,
} from "@stockcontrol/contracts";

import type { CapturedPhoto } from "../scan/photo-tray";
import { proposalFor, selectionName, type Proposal, type ReceiptSelection } from "./selection";

/*
 * The Goods in list, as a state machine with no I/O in it.
 *
 * A line is one thing that arrived. It is born on this device (a photograph, a
 * scanned code, a catalogue match) and only ever leaves it by a person pressing
 * Identify or Add, so every stage that costs money or changes stock is a
 * deliberate act and not a side effect of a state change in here.
 *
 *   Held      nothing has been sent. Photographs are in memory only.
 *   Sending   the photographs are going up and the job is being queued.
 *   Reading   the server is working on it.
 *   Reviewed  there is something to add, or nothing and a person must say what.
 *   Adding    the stock entry is in flight.
 *   Added     done. Kept on screen as a receipt until the list is cleared.
 */
export type LinePhase = "Held" | "Sending" | "Reading" | "Reviewed" | "Adding" | "Added";

export interface LineHint {
  readonly name?: string;
  readonly partNumber?: string;
}

export interface DuplicateOf {
  readonly itemId: string;
  readonly name: string;
  readonly reference: string;
  readonly unit: string;
  readonly onHand: string;
}

export interface GoodsLine {
  readonly id: string;
  readonly phase: LinePhase;
  /** On this device only. Emptied when the line is added or removed. */
  readonly photos: readonly CapturedPhoto[];
  /** A code that matched nothing and has no photograph with it. */
  readonly code: string | null;
  readonly hint: LineHint | null;
  /** Text, because it is a field somebody is typing into. */
  readonly quantity: string;
  /** The client id of the next recognition session this line will start. */
  readonly sessionKey: string;
  readonly sessionId: string | null;
  readonly session: RecognitionSessionView | null;
  readonly choice: ReceiptSelection | null;
  readonly proposal: Proposal | null;
  /** The person has said yes to a proposal that needed it. */
  readonly checked: boolean;
  readonly acknowledgedDuplicatePartNumber: boolean;
  readonly duplicateOf: DuplicateOf | null;
  /** Plain English, shown on the line. Cleared by the next attempt. */
  readonly error: string | null;
  /** What the recogniser said about why it had nothing, when it said. */
  readonly problem: string | null;
  readonly addedSummary: string | null;
  /** The first retained photograph, for a line rebuilt after a reload. */
  readonly thumbnailUrl: string | null;
}

export interface GoodsState {
  readonly lines: readonly GoodsLine[];
}

export const initialGoodsState: GoodsState = { lines: [] };

export const DEFAULT_QUANTITY = "1";

export const isQuantity = (quantity: string): boolean =>
  /^\d+(?:\.\d{1,3})?$/u.test(quantity) &&
  Number(quantity) > 0 &&
  Number(quantity) <= 1_000_000_000;

export interface NewLineInput {
  readonly id: string;
  readonly sessionKey: string;
  readonly photos?: readonly CapturedPhoto[];
  readonly code?: string;
  readonly hint?: LineHint;
  /** A line that is already known to be a catalogue item needs nothing read. */
  readonly choice?: ReceiptSelection;
  readonly quantity?: string;
}

export const newLine = (input: NewLineInput): GoodsLine => {
  const choice = input.choice ?? null;
  const hinted =
    choice === null && input.hint?.name !== undefined && input.hint.name.trim() !== ""
      ? ({
          kind: "NewItem",
          candidateId: null,
          reference: null,
          name: input.hint.name.trim(),
          unit: "each",
          barcode: null,
          partNumber: input.hint.partNumber ?? null,
        } satisfies ReceiptSelection)
      : null;

  return {
    id: input.id,
    phase: choice !== null || hinted !== null ? "Reviewed" : "Held",
    photos: input.photos ?? [],
    code: input.code ?? null,
    hint: input.hint ?? null,
    quantity: input.quantity ?? DEFAULT_QUANTITY,
    sessionKey: input.sessionKey,
    sessionId: null,
    session: null,
    choice: choice ?? hinted,
    proposal: null,
    // A catalogue match came from a barcode or a link the person followed, and a
    // typed name is the person's own words: neither is a guess to be confirmed.
    checked: choice !== null || hinted !== null,
    acknowledgedDuplicatePartNumber: false,
    duplicateOf: null,
    error: null,
    problem: null,
    addedSummary: null,
    thumbnailUrl: null,
  };
};

/**
 * A line rebuilt from the server's record of it after a reload. Nothing but
 * the server's word survives a reload, so a session that is still working is
 * "Reading" and one that has finished is read again to find out what it found.
 */
export const recoveredLine = (
  row: RecognitionQueueRowView,
  quantity: string,
  sessionKey: string,
): GoodsLine => {
  const base = newLine({ id: row.id, sessionKey, quantity });
  const working = row.status !== "AwaitingUpload" && !isEnded(row.status);
  return {
    ...base,
    phase: working ? "Reading" : "Reviewed",
    sessionId: row.id,
    thumbnailUrl: row.thumbnailUrl,
    problem: row.problem,
    error: working
      ? null
      : row.status === "AwaitingUpload"
        ? "This photo never finished sending. Photograph it again, or type what it is."
        : endedMessageFor(row.status),
  };
};

export type GoodsAction =
  | { readonly type: "LinesAdded"; readonly lines: readonly GoodsLine[] }
  | { readonly type: "LineRemoved"; readonly id: string }
  | { readonly type: "QuantityChanged"; readonly id: string; readonly quantity: string }
  | {
      readonly type: "PhotosAttached";
      readonly id: string;
      readonly photos: readonly CapturedPhoto[];
      readonly sessionKey: string;
    }
  | { readonly type: "Chosen"; readonly id: string; readonly selection: ReceiptSelection }
  | { readonly type: "Accepted"; readonly id: string }
  /** One yes for every suggestion that is waiting for one. */
  | { readonly type: "AcceptedAll" }
  | { readonly type: "ReadAgain"; readonly id: string; readonly sessionKey: string }
  /** The person will say what it is themselves: the photographs are never sent. */
  | { readonly type: "TypedInstead"; readonly id: string; readonly selection: ReceiptSelection }
  | { readonly type: "SendingStarted"; readonly ids: readonly string[] }
  | { readonly type: "Sent"; readonly id: string; readonly sessionId: string }
  | {
      readonly type: "SendFailed";
      readonly id: string;
      readonly message: string;
      readonly sessionKey: string;
    }
  | { readonly type: "SessionRead"; readonly id: string; readonly session: RecognitionSessionView }
  | { readonly type: "AddStarted"; readonly ids: readonly string[] }
  | { readonly type: "AddSucceeded"; readonly id: string; readonly summary: string }
  | {
      readonly type: "AddRefused";
      readonly id: string;
      readonly message: string;
      readonly duplicateOf?: DuplicateOf;
    }
  | { readonly type: "DuplicateAcknowledged"; readonly id: string }
  | { readonly type: "AddedCleared" };

const update = (
  state: GoodsState,
  id: string,
  change: (line: GoodsLine) => GoodsLine,
): GoodsState => ({
  lines: state.lines.map((line) => (line.id === id ? change(line) : line)),
});

const isEnded = (status: RecognitionSessionStatus): boolean =>
  status === "Failed" || status === "Cancelled" || status === "Expired";

/** Words for a session that ended without something to review. */
const endedMessageFor = (status: RecognitionSessionStatus): string => {
  if (status === "Expired") return "This took too long and was dropped. Photograph it again.";
  if (status === "Cancelled") return "This was cancelled.";
  return "The photo could not be used. Photograph it again, or type what it is.";
};

export function goodsReducer(state: GoodsState, action: GoodsAction): GoodsState {
  switch (action.type) {
    case "LinesAdded": {
      const known = new Set(state.lines.map((line) => line.id));
      return { lines: [...state.lines, ...action.lines.filter((line) => !known.has(line.id))] };
    }

    case "LineRemoved":
      return { lines: state.lines.filter((line) => line.id !== action.id) };

    case "QuantityChanged":
      return update(state, action.id, (line) => ({
        ...line,
        quantity: action.quantity,
        // A quantity the server already refused is a different command now.
        error: line.phase === "Reviewed" ? null : line.error,
      }));

    case "PhotosAttached":
      return update(state, action.id, (line) => ({
        ...line,
        photos: [...line.photos, ...action.photos],
        // Another look at the same thing, so whatever was read from the first
        // photograph is stale. The old session, if any, is cancelled by the page.
        phase: "Held",
        sessionId: null,
        session: null,
        sessionKey: action.sessionKey,
        choice: line.hint === null ? null : line.choice,
        proposal: null,
        checked: false,
        error: null,
        problem: null,
        duplicateOf: null,
      }));

    case "Chosen":
      return update(state, action.id, (line) => ({
        ...line,
        choice: action.selection,
        // Picking one is the saying yes. So is typing a name.
        checked: true,
        error: null,
        duplicateOf: null,
        acknowledgedDuplicatePartNumber: false,
      }));

    case "Accepted":
      return update(state, action.id, (line) => ({ ...line, checked: true, error: null }));

    case "AcceptedAll":
      return {
        lines: state.lines.map((line) =>
          line.phase === "Reviewed" && line.choice !== null && !line.checked
            ? { ...line, checked: true, error: null }
            : line,
        ),
      };

    case "ReadAgain":
      return update(state, action.id, (line) => ({
        ...line,
        phase: "Held",
        sessionId: null,
        session: null,
        sessionKey: action.sessionKey,
        choice: line.hint === null ? null : line.choice,
        proposal: null,
        checked: false,
        error: null,
        problem: null,
        duplicateOf: null,
      }));

    case "TypedInstead":
      return update(state, action.id, (line) => ({
        ...line,
        phase: "Reviewed",
        sessionId: null,
        session: null,
        choice: action.selection,
        proposal: null,
        // Typing a name is the person's own word, so there is nothing to confirm.
        checked: true,
        error: null,
        problem: null,
        duplicateOf: null,
      }));

    case "SendingStarted": {
      const ids = new Set(action.ids);
      return {
        lines: state.lines.map((line) =>
          ids.has(line.id) ? { ...line, phase: "Sending" as const, error: null } : line,
        ),
      };
    }

    case "Sent":
      return update(state, action.id, (line) => ({
        ...line,
        phase: "Reading",
        sessionId: action.sessionId,
      }));

    case "SendFailed":
      return update(state, action.id, (line) => ({
        ...line,
        phase: "Held",
        sessionId: null,
        sessionKey: action.sessionKey,
        error: action.message,
      }));

    case "SessionRead": {
      const { session } = action;
      return update(state, action.id, (line) => {
        if (line.phase === "Adding" || line.phase === "Added") return line;

        if (session.status === "ReviewReady") {
          const proposal = proposalFor(session);
          // What a person already typed or picked is theirs, not the recogniser's.
          const keep = line.checked && line.choice !== null;
          const problem =
            proposal === null
              ? (session.stageReports.find(
                  (report) => report.stage === "Vlm" && report.outcome !== "Succeeded",
                )?.observations[0] ?? null)
              : null;
          return {
            ...line,
            phase: "Reviewed",
            sessionId: session.id,
            session,
            proposal,
            choice: keep ? line.choice : (proposal?.selection ?? line.choice),
            checked: keep ? true : proposal !== null && !proposal.needsCheck,
            problem,
            error: null,
          };
        }

        if (isEnded(session.status)) {
          return {
            ...line,
            phase: line.photos.length > 0 ? "Held" : "Reviewed",
            sessionId: line.photos.length > 0 ? null : session.id,
            session: line.photos.length > 0 ? null : session,
            error: endedMessageFor(session.status),
          };
        }

        return { ...line, phase: "Reading", sessionId: session.id };
      });
    }

    case "AddStarted": {
      const ids = new Set(action.ids);
      return {
        lines: state.lines.map((line) =>
          ids.has(line.id) ? { ...line, phase: "Adding" as const, error: null } : line,
        ),
      };
    }

    case "AddSucceeded":
      return update(state, action.id, (line) => ({
        ...line,
        phase: "Added",
        photos: [],
        addedSummary: action.summary,
        error: null,
        duplicateOf: null,
      }));

    case "AddRefused":
      return update(state, action.id, (line) => ({
        ...line,
        phase: "Reviewed",
        error: action.message,
        duplicateOf: action.duplicateOf ?? null,
      }));

    case "DuplicateAcknowledged":
      return update(state, action.id, (line) => ({
        ...line,
        acknowledgedDuplicatePartNumber: true,
        error: null,
        duplicateOf: null,
      }));

    case "AddedCleared":
      return { lines: state.lines.filter((line) => line.phase !== "Added") };
  }
}

/** Whether Add would do something for this line right now. */
export const isReady = (line: GoodsLine): boolean =>
  line.phase === "Reviewed" &&
  line.choice !== null &&
  selectionName(line.choice).trim() !== "" &&
  line.checked &&
  isQuantity(line.quantity);

export interface GoodsSummary {
  /** Photographs waiting for the Identify press. */
  readonly toIdentify: readonly GoodsLine[];
  readonly ready: readonly GoodsLine[];
  /** Reviewed, but a person still has to decide something. */
  readonly needAttention: readonly GoodsLine[];
  /** Suggestions that only need a yes, which one press can give. */
  readonly awaitingYes: readonly GoodsLine[];
  readonly working: number;
  readonly added: number;
  readonly units: number;
}

export const summarise = (lines: readonly GoodsLine[]): GoodsSummary => {
  const ready = lines.filter(isReady);
  return {
    toIdentify: lines.filter((line) => line.phase === "Held" && line.photos.length > 0),
    ready,
    needAttention: lines.filter(
      (line) =>
        !isReady(line) &&
        (line.phase === "Reviewed" || (line.phase === "Held" && line.photos.length === 0)),
    ),
    awaitingYes: lines.filter(
      (line) => line.phase === "Reviewed" && line.choice !== null && !line.checked,
    ),
    working: lines.filter((line) => line.phase === "Sending" || line.phase === "Reading").length,
    added: lines.filter((line) => line.phase === "Added").length,
    units: ready.reduce((sum, line) => sum + Number(line.quantity), 0),
  };
};

import {
  roleHasCapability,
  type Capability,
  type ReceiptReviewSuggestionInput,
  type UserRole,
} from "@stockcontrol/contracts";

import { isRecord, sanitise } from "../ai/ai-support";
import { findToolSpec, ToolValidationError } from "../integrations/mcp/mcp-tool-catalogue";
import {
  runReadTool,
  type ToolActor,
  type ToolRunnerServices,
} from "../integrations/mcp/mcp-tool-runner";
import {
  recentDeliveries,
  recentUsage,
  reorderSuggestions,
  stockOverview,
} from "./assistant-reads";
import { isStockCaptureEnabled } from "../stock-capture/capture-configuration";
import { countQueue } from "../stock-capture/queue-rows";
import type { ChangeLookups } from "./assistant-lookups";

/*
 * What the assistant can do. Two kinds, and the difference is the safety model:
 *
 * - A read tool runs as soon as the model asks, under the signed-in person's
 *   own role, and its result goes back to the model.
 * - A write tool never runs when the model asks. The model's request becomes a
 *   proposed change with the arguments frozen, which a person confirms in the
 *   chat; only that confirmation runs it. So there is no path from text the
 *   model read (an item name, a note, words on a photographed delivery note)
 *   to a change in the stock record that does not pass through a person's
 *   press, and the person sees what will happen, in names, before pressing.
 *
 * Arguments are validated by the same specs the MCP endpoint uses, so a
 * quantity or an id is held to one definition of "valid" everywhere.
 */

export const MAX_ROWS_TO_MODEL = 25;
const MAX_STRING_TO_MODEL = 400;
const MAX_RESULT_CHARACTERS = 12_000;

export interface AssistantToolContext {
  readonly services: ToolRunnerServices;
  readonly actor: ToolActor;
  readonly now: Date;
}

interface ToolBase {
  readonly name: string;
  readonly capability: Capability;
  /** Absent from the model's tool list unless assisted stock capture is switched on. */
  readonly requiresStockCapture?: true;
  readonly description: string;
  /** JSON Schema for the model. Bookkeeping fields the model need not supply are absent. */
  readonly parameters: Readonly<Record<string, unknown>>;
  /** What the step line says the assistant looked at or is proposing. */
  readonly label: (args: Readonly<Record<string, unknown>>) => string;
  /** Throws `ToolValidationError` with a plain-English reason. */
  readonly validate: (args: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>;
}

export interface AssistantReadTool extends ToolBase {
  readonly kind: "read";
  readonly run: (
    context: AssistantToolContext,
    args: Readonly<Record<string, unknown>>,
  ) => Promise<unknown>;
}

export interface AssistantWriteTool extends ToolBase {
  readonly kind: "write";
  /** The sentence on the confirmation card, from names the database vouches for. */
  readonly describe: (
    args: Readonly<Record<string, unknown>>,
    lookups: ChangeLookups,
  ) => Promise<{ readonly summary: string; readonly details: readonly string[] }>;
}

export type AssistantTool = AssistantReadTool | AssistantWriteTool;

// ---- helpers -----------------------------------------------------------

const BOOKKEEPING = new Set(["actionSummary", "idempotencyKey"]);

const modelSchema = (
  schema: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> => {
  const properties = isRecord(schema["properties"]) ? schema["properties"] : {};
  const required = Array.isArray(schema["required"]) ? (schema["required"] as string[]) : [];
  return {
    type: "object",
    additionalProperties: false,
    properties: Object.fromEntries(
      Object.entries(properties).filter(([key]) => !BOOKKEEPING.has(key)),
    ),
    required: required.filter((key) => !BOOKKEEPING.has(key)),
  };
};

/** Models write 6 where the contract wants "6". Coerce rather than bounce it. */
const QUANTITY_FIELDS = ["quantity", "countedQuantity", "lowStockThreshold"] as const;

const tidy = (args: Readonly<Record<string, unknown>>): Record<string, unknown> => {
  const copy: Record<string, unknown> = { ...args };
  for (const field of QUANTITY_FIELDS) {
    const value = copy[field];
    if (typeof value === "number" && Number.isFinite(value)) copy[field] = String(value);
  }
  for (const [key, value] of Object.entries(copy)) {
    if (value === "" || value === undefined) delete copy[key];
  }
  return copy;
};

const specFor = (name: string): NonNullable<ReturnType<typeof findToolSpec>> => {
  const spec = findToolSpec(name);
  if (spec === undefined) throw new Error(`The tool catalogue has no ${name}.`);
  return spec;
};

const quoted = (value: unknown): string =>
  typeof value === "string" && value.length > 0 ? `“${sanitise(value, 60)}”` : "";

// ---- model-facing result trimming --------------------------------------

/**
 * A tool result is read by the model and paid for by the token, so it is cut
 * down before it goes back: no URLs (a photo link is noise to a model), no
 * contact details, long lists shortened with a note that says so, long strings
 * clipped. The model is told when something was left out, so it can say so to
 * the person instead of presenting a partial list as the whole.
 */
/*
 * Who did something is staff monitoring data, and the AI notice promises that
 * no username or display name goes to the provider. The model has no need of
 * these to answer a stock question, so they are dropped from every result.
 * list_users is the one deliberate exception, because assigning a person to a
 * job needs a name to match: it returns `name`, which is not in this set.
 */
const PERSON_NAME_KEYS: ReadonlySet<string> = new Set([
  "actorName",
  "requestedByName",
  "decidedByName",
  "createdByName",
  "displayName",
  "username",
]);

export const trimForModel = (value: unknown, depth = 0): unknown => {
  if (typeof value === "string") return sanitise(value, MAX_STRING_TO_MODEL);
  if (Array.isArray(value)) {
    const items = (value as unknown[])
      .slice(0, MAX_ROWS_TO_MODEL)
      .map((v) => trimForModel(v, depth + 1));
    return value.length > MAX_ROWS_TO_MODEL
      ? [...items, { note: `${String(value.length - MAX_ROWS_TO_MODEL)} more not shown` }]
      : items;
  }
  if (isRecord(value)) {
    if (depth > 6) return undefined;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (
        /url$/iu.test(key) ||
        key === "photos" ||
        key === "email" ||
        key === "recentTransactions" ||
        PERSON_NAME_KEYS.has(key)
      ) {
        continue;
      }
      out[key] = trimForModel(entry, depth + 1);
    }
    return out;
  }
  return value;
};

export const serialiseResult = (value: unknown): string => {
  const text = JSON.stringify(trimForModel(value));
  return text.length <= MAX_RESULT_CHARACTERS
    ? text
    : JSON.stringify({
        error:
          "That result was too large to show. Ask for fewer items, or narrow the search, and try again.",
      });
};

// ---- read tools --------------------------------------------------------

const fromSpec = (
  name: string,
  options: {
    readonly description: string;
    readonly label: (args: Readonly<Record<string, unknown>>) => string;
    readonly defaults?: Readonly<Record<string, unknown>>;
  },
): AssistantReadTool => {
  const spec = specFor(name);
  return {
    kind: "read",
    name,
    capability: spec.capability,
    ...(spec.requiresStockCapture === true ? { requiresStockCapture: true } : {}),
    description: options.description,
    parameters: modelSchema(spec.inputSchema),
    label: options.label,
    validate: (args) => spec.validate({ ...options.defaults, ...tidy(args) }),
    run: (context, args) => runReadTool(context.services, name, args, context.actor),
  };
};

const noArguments = {
  type: "object",
  additionalProperties: false,
  properties: {},
  required: [],
} as const;

const readTools: readonly AssistantReadTool[] = [
  fromSpec("list_receipt_reviews", {
    description: specFor("list_receipt_reviews").description,
    label: () => "Read receipt review queue",
  }),
  {
    kind: "read",
    name: "suggest_photo_item",
    capability: "manageStock",
    requiresStockCapture: true,
    description:
      "Suggest editable receiving fields for one part in the photo attached to this message. Report only a clear part name or exact visible part number. This does not create a receipt or save any photos.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string", maxLength: 160 },
        partNumber: { type: "string", maxLength: 120 },
      },
    },
    label: () => "Read item from photo",
    validate: (args) =>
      Object.fromEntries(
        Object.entries(args)
          .filter(
            (entry): entry is [string, string] =>
              (entry[0] === "name" || entry[0] === "partNumber") &&
              typeof entry[1] === "string" &&
              entry[1].trim() !== "",
          )
          .map(([key, value]) => [key, sanitise(value, key === "name" ? 160 : 120)]),
      ),
    run: (_, args) => Promise.resolve(args),
  },
  {
    kind: "read",
    name: "stock_overview",
    capability: "view",
    description:
      "A summary of the whole stock record: how many items exist and how many are in stock, which locations and vans hold what, how many are low, open reservations and pending requests, and the items with the most stock. Use this first for broad questions such as “what is in the inventory?”, “how are we doing?” or “what do we have?”.",
    parameters: noArguments,
    label: () => "Stock overview",
    validate: () => ({}),
    run: ({ services }) => stockOverview(services.database),
  },
  fromSpec("search_items", {
    description:
      "Find catalogue items. Every word you give must appear somewhere in the item's name, reference, part number or barcode, so use one or two distinctive words (“elbow 22”), not a sentence. Leave search empty to list items in reference order. Each result has its id, unit and stock figures (onHand, inStores, atJobSites, reserved, available). Pass the id to other tools.",
    label: (args) =>
      typeof args["search"] === "string" && args["search"] !== ""
        ? `Items matching ${quoted(args["search"])}`
        : "Item list",
    defaults: { limit: 20 },
  }),
  fromSpec("lookup_item", {
    description:
      "Resolve a scanned or typed code, such as an item reference, a supplier barcode or a part number, to one item with its balances by location.",
    label: (args) => `Item for code ${quoted(args["code"])}`,
  }),
  fromSpec("get_item", {
    description:
      "Everything about one item by id: stock in every location (stores, vans, job sites), reservations and its thresholds.",
    label: () => "Item details",
  }),
  fromSpec("list_low_stock_items", {
    description:
      "Items at or below their low-stock threshold. Use for “what are we running low on?”.",
    label: () => "Items running low",
    defaults: { limit: 50 },
  }),
  {
    kind: "read",
    name: "recent_usage",
    capability: "view",
    description:
      "How much of one item left the stores by issue or collection in the last N days, and the average per day. Use for demand questions.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["itemId"],
      properties: {
        itemId: { type: "string", description: "The item's id from search_items." },
        days: { type: "integer", minimum: 1, maximum: 365, description: "Default 30." },
      },
    },
    label: (args) =>
      `Recent use over ${typeof args["days"] === "number" ? String(args["days"]) : "30"} days`,
    validate: (args) => {
      const itemId = args["itemId"];
      if (
        typeof itemId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(itemId)
      ) {
        throw new ToolValidationError("itemId", "itemId must be an item id from search_items.");
      }
      return { itemId, days: args["days"] };
    },
    run: ({ services, now }, args) => recentUsage(services.database, args, now),
  },
  {
    kind: "read",
    name: "reorder_suggestions",
    capability: "manageStock",
    description:
      "Items worth reordering: at or below their low-stock level, or running out within two weeks at the recent rate of use, with a suggested order quantity and the rule behind it. State that rule when you present the list; it is a prompt to look, not a purchase decision.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        days: {
          type: "integer",
          minimum: 1,
          maximum: 365,
          description: "How many days of use to base it on. Default 30.",
        },
      },
      required: [],
    },
    label: () => "Reorder suggestions",
    validate: (args) => ({ days: args["days"] }),
    run: ({ services, now }, args) => reorderSuggestions(services.database, args, now),
  },
  {
    kind: "read",
    name: "recent_deliveries",
    capability: "view",
    description:
      "Stock received into the stores in the last N days (newest first): item, quantity and where it went.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        days: { type: "integer", minimum: 1, maximum: 90, description: "Default 30." },
      },
      required: [],
    },
    label: () => "Recent deliveries",
    validate: (args) => ({ days: args["days"] }),
    run: ({ services, now }, args) => recentDeliveries(services.database, args, now),
  },
  {
    kind: "read",
    name: "review_queue",
    capability: "manageStock",
    requiresStockCapture: true,
    description:
      "How many items the person has photographed that are waiting on their Goods in list: ready for them to check, still being read, and could not be read. Counts only. Use for “is anything waiting for me?” or “what is on my Goods in list?”. When any are waiting, point them to it with the link [Goods in](/stock-capture). Use list_receipt_reviews when you need the item details.",
    parameters: noArguments,
    label: () => "Goods in",
    validate: () => ({}),
    run: ({ services, actor }) => countQueue(services.database, actor.id),
  },
  fromSpec("list_transactions", {
    description:
      "The stock ledger: who moved what, where and when. Filter by item id, job id and a date range of at most 31 days (ISO timestamps).",
    label: () => "Stock movements",
    defaults: { limit: 20 },
  }),
  fromSpec("list_jobs", {
    description:
      "Jobs, newest first. Filter by status (Open or Closed) or search by number, name or customer.",
    label: (args) =>
      typeof args["search"] === "string" && args["search"] !== ""
        ? `Jobs matching ${quoted(args["search"])}`
        : "Jobs",
    defaults: { limit: 20 },
  }),
  fromSpec("get_job", {
    description:
      "One job by id: customer, status, who is assigned, reservations and the stock issued to it.",
    label: () => "Job details",
  }),
  fromSpec("list_reservations", {
    description: "Open reservations of stock for jobs, with what is still to be collected.",
    label: () => "Open reservations",
    defaults: { limit: 30 },
  }),
  fromSpec("list_stock_requests", {
    description:
      "Stock requests raised by engineers. Filter by status (Pending, Approved, Rejected, Cancelled), item id or job id.",
    label: () => "Stock requests",
    defaults: { limit: 20 },
  }),
  fromSpec("list_locations", {
    description:
      "Locations that can hold stock: stores, vans and job sites, with their ids. Use search_locations to find one by name.",
    label: () => "Locations",
    defaults: { limit: 50 },
  }),
  fromSpec("search_locations", {
    description: "Find a store, van or place by name or code. Returns ids to use in stock changes.",
    label: (args) => `Locations matching ${quoted(args["query"])}`,
  }),
  {
    ...fromSpec("list_users", {
      description:
        "People who use StockControl: id, name and role. Needed only to assign someone to a job.",
      label: () => "People",
    }),
    run: async (context, args) => {
      const result = await runReadTool(context.services, "list_users", args, context.actor);
      const users =
        isRecord(result) && Array.isArray(result["users"]) ? (result["users"] as unknown[]) : [];
      return {
        users: users.filter(isRecord).map((user) => ({
          id: user["id"],
          name: user["displayName"],
          role: user["role"],
          isActive: user["isActive"],
        })),
      };
    },
  },
];

// ---- write tools -------------------------------------------------------

const numeric = (value: unknown): string => {
  const text = typeof value === "string" ? value : "";
  return text.includes(".") ? text.replace(/0+$/u, "").replace(/\.$/u, "") : text;
};

const nameOf = (item: { reference: string; name: string } | undefined): string =>
  item === undefined ? "an item that no longer exists" : `${item.name} (${item.reference})`;

const str = (value: unknown): string => (typeof value === "string" ? value : "");

type Describer = AssistantWriteTool["describe"];

const writeFromSpec = (
  name: string,
  options: {
    readonly description: string;
    readonly label: (args: Readonly<Record<string, unknown>>) => string;
    readonly describe: Describer;
  },
): AssistantWriteTool => {
  const spec = specFor(name);
  return {
    kind: "write",
    name,
    capability: spec.capability,
    ...(spec.requiresStockCapture === true ? { requiresStockCapture: true } : {}),
    description: `${options.description} This only PROPOSES the change: the person is shown a confirmation card and nothing happens until they press Confirm. Say so, and do not claim it is done.`,
    parameters: modelSchema(spec.inputSchema),
    label: options.label,
    describe: options.describe,
    validate: (args) =>
      // The bookkeeping fields the model never sees are filled with values the
      // spec accepts; the real action id replaces the key before anything runs.
      spec.validate({
        ...tidy(args),
        actionSummary: "proposed by the assistant",
        idempotencyKey: "pending",
      }),
  };
};

const writeTools: readonly AssistantWriteTool[] = [
  writeFromSpec("suggest_receipt_details", {
    description: specFor("suggest_receipt_details").description,
    label: () => "Prepare receipt suggestions",
    describe: (args) => {
      const drafts = args["drafts"] as readonly ReceiptReviewSuggestionInput[];
      return Promise.resolve({
        summary: `Save suggestions for ${drafts.length} receipt${drafts.length === 1 ? "" : "s"}`,
        details: drafts.map(
          ({ sessionId, suggestion }) =>
            `Receipt ${sessionId.slice(0, 8)} · ${Object.entries(suggestion)
              .map(
                ([key, value]: [string, string]) =>
                  `${key === "candidateId" ? "Catalogue candidate" : key === "partNumber" ? "Part number" : key}: ${sanitise(value, 160)}`,
              )
              .join(" · ")}`,
        ),
      });
    },
  }),
  writeFromSpec("receive_stock", {
    description: "Book a quantity of an item into a store or van, for example a delivery.",
    label: () => "Receive stock",
    describe: async (args, lookups) => {
      const [item, location] = await Promise.all([
        lookups.item(str(args["itemId"])),
        lookups.location(str(args["locationId"])),
      ]);
      return {
        summary:
          `Receive ${numeric(args["quantity"])} ${item?.unit ?? ""} of ${nameOf(item)} into ${location ?? "an unknown location"}`.replace(
            /\s+/gu,
            " ",
          ),
        details: [],
      };
    },
  }),
  writeFromSpec("issue_stock", {
    description: "Issue a quantity of an item out of a store or van, optionally to a job.",
    label: () => "Issue stock",
    describe: async (args, lookups) => {
      const [item, location, job] = await Promise.all([
        lookups.item(str(args["itemId"])),
        lookups.location(str(args["locationId"])),
        args["jobId"] === undefined ? Promise.resolve(undefined) : lookups.job(str(args["jobId"])),
      ]);
      return {
        summary:
          `Issue ${numeric(args["quantity"])} ${item?.unit ?? ""} of ${nameOf(item)} from ${location ?? "an unknown location"}${job === undefined ? "" : ` to job ${job}`}`.replace(
            /\s+/gu,
            " ",
          ),
        details: [],
      };
    },
  }),
  writeFromSpec("transfer_stock", {
    description: "Move a quantity of an item from one location to another, such as store to van.",
    label: () => "Move stock",
    describe: async (args, lookups) => {
      const [item, from, to] = await Promise.all([
        lookups.item(str(args["itemId"])),
        lookups.location(str(args["fromLocationId"])),
        lookups.location(str(args["toLocationId"])),
      ]);
      return {
        summary:
          `Move ${numeric(args["quantity"])} ${item?.unit ?? ""} of ${nameOf(item)} from ${from ?? "an unknown location"} to ${to ?? "an unknown location"}`.replace(
            /\s+/gu,
            " ",
          ),
        details: [],
      };
    },
  }),
  writeFromSpec("adjust_stock", {
    description:
      "Correct the recorded quantity of an item in one location to a counted figure (a stocktake correction). Needs a reason.",
    label: () => "Correct stock count",
    describe: async (args, lookups) => {
      const itemId = str(args["itemId"]);
      const locationId = str(args["locationId"]);
      const [item, location, recorded] = await Promise.all([
        lookups.item(itemId),
        lookups.location(locationId),
        lookups.recorded(itemId, locationId),
      ]);
      return {
        summary:
          `Set the recorded stock of ${nameOf(item)} in ${location ?? "an unknown location"} to ${numeric(args["countedQuantity"])} ${item?.unit ?? ""}`.replace(
            /\s+/gu,
            " ",
          ),
        details: [
          `Currently recorded: ${recorded === undefined ? "nothing" : `${recorded} ${item?.unit ?? ""}`.trim()}`,
          `Reason: ${sanitise(str(args["reason"]), 200)}`,
        ],
      };
    },
  }),
  writeFromSpec("reserve_stock", {
    description: "Reserve a quantity of an item for an open job.",
    label: () => "Reserve stock",
    describe: async (args, lookups) => {
      const [item, job] = await Promise.all([
        lookups.item(str(args["itemId"])),
        lookups.job(str(args["jobId"])),
      ]);
      return {
        summary:
          `Reserve ${numeric(args["quantity"])} ${item?.unit ?? ""} of ${nameOf(item)} for job ${job ?? "unknown"}`.replace(
            /\s+/gu,
            " ",
          ),
        details: [],
      };
    },
  }),
  writeFromSpec("collect_reserved_stock", {
    description:
      "Record that reserved stock was collected from a location (use list_reservations for the reservation id).",
    label: () => "Collect reserved stock",
    describe: async (args, lookups) => {
      const [reservation, location] = await Promise.all([
        lookups.reservation(str(args["reservationId"])),
        lookups.location(str(args["sourceLocationId"])),
      ]);
      return {
        summary:
          `Collect ${numeric(args["quantity"])} ${reservation?.item?.unit ?? ""} of ${nameOf(reservation?.item)} for job ${reservation?.jobLabel ?? "unknown"} from ${location ?? "an unknown location"}`.replace(
            /\s+/gu,
            " ",
          ),
        details: reservation === undefined ? [] : [`Still to collect: ${reservation.outstanding}`],
      };
    },
  }),
  writeFromSpec("release_reservation", {
    description: "Release a reservation so the stock is available again. Needs a reason.",
    label: () => "Release reservation",
    describe: async (args, lookups) => {
      const reservation = await lookups.reservation(str(args["reservationId"]));
      return {
        summary: `Release the reservation of ${nameOf(reservation?.item)} for job ${reservation?.jobLabel ?? "unknown"}`,
        details: [`Reason: ${sanitise(str(args["reason"]), 200)}`],
      };
    },
  }),
  writeFromSpec("request_stock", {
    description: "Raise a stock request for an item, optionally for a job.",
    label: () => "Request stock",
    describe: async (args, lookups) => {
      const [item, job] = await Promise.all([
        lookups.item(str(args["itemId"])),
        args["jobId"] === undefined ? Promise.resolve(undefined) : lookups.job(str(args["jobId"])),
      ]);
      return {
        summary:
          `Request ${numeric(args["quantity"])} ${item?.unit ?? ""} of ${nameOf(item)}${job === undefined ? "" : ` for job ${job}`}`.replace(
            /\s+/gu,
            " ",
          ),
        details: [],
      };
    },
  }),
  writeFromSpec("cancel_stock_request", {
    description: "Withdraw one of your own pending stock requests.",
    label: () => "Cancel stock request",
    describe: async (args, lookups) => {
      const request = await lookups.request(str(args["requestId"]));
      return {
        summary:
          `Cancel stock request ${request?.reference ?? ""} for ${request === undefined ? "" : `${numeric(request.quantity)} of ${nameOf(request.item)}`}`
            .replace(/\s+/gu, " ")
            .trim(),
        details: [],
      };
    },
  }),
  writeFromSpec("approve_stock_request", {
    description: "Approve a pending stock request, optionally for a smaller quantity.",
    label: () => "Approve stock request",
    describe: async (args, lookups) => {
      const request = await lookups.request(str(args["requestId"]));
      const quantity =
        args["quantity"] === undefined ? (request?.quantity ?? "") : str(args["quantity"]);
      return {
        summary:
          `Approve stock request ${request?.reference ?? ""}: ${numeric(quantity)} ${request?.item?.unit ?? ""} of ${nameOf(request?.item)}`.replace(
            /\s+/gu,
            " ",
          ),
        details: [],
      };
    },
  }),
  writeFromSpec("reject_stock_request", {
    description: "Reject a pending stock request. Needs a reason the engineer will see.",
    label: () => "Reject stock request",
    describe: async (args, lookups) => {
      const request = await lookups.request(str(args["requestId"]));
      return {
        summary:
          `Reject stock request ${request?.reference ?? ""} for ${nameOf(request?.item)}`.replace(
            /\s+/gu,
            " ",
          ),
        details: [`Reason: ${sanitise(str(args["decisionNote"]), 200)}`],
      };
    },
  }),
  writeFromSpec("create_item", {
    description: "Add a new item to the catalogue. Leave reference empty to have one assigned.",
    label: () => "Add catalogue item",
    describe: (args) =>
      Promise.resolve({
        summary: `Add a new catalogue item: ${sanitise(str(args["name"]), 120)} (sold by the ${sanitise(str(args["unit"]), 20)})`,
        details: [
          ...(args["reference"] === undefined
            ? ["Reference: assigned automatically"]
            : [`Reference: ${sanitise(str(args["reference"]), 40)}`]),
          ...(args["partNumber"] === undefined
            ? []
            : [`Part number: ${sanitise(str(args["partNumber"]), 60)}`]),
          ...(args["lowStockThreshold"] === undefined
            ? []
            : [`Low-stock level: ${numeric(args["lowStockThreshold"])}`]),
        ],
      }),
  }),
  writeFromSpec("update_item", {
    description:
      "Change an item's name, unit, barcode, part number or low-stock threshold. Send only the fields to change; null clears an optional field.",
    label: () => "Edit catalogue item",
    describe: async (args, lookups) => {
      const item = await lookups.item(str(args["itemId"]));
      const changes = ["name", "unit", "barcode", "partNumber", "lowStockThreshold"]
        .filter((field) => Object.prototype.hasOwnProperty.call(args, field))
        .map(
          (field) =>
            `${field}: ${args[field] === null ? "cleared" : sanitise(String(args[field] as string), 120)}`,
        );
      return { summary: `Edit ${nameOf(item)}`, details: changes };
    },
  }),
  writeFromSpec("archive_item", {
    description: "Archive an item so it no longer appears in searches. Its history is kept.",
    label: () => "Archive item",
    describe: async (args, lookups) => ({
      summary: `Archive ${nameOf(await lookups.item(str(args["itemId"])))}`,
      details: ["It will stop appearing in searches. Its history is kept."],
    }),
  }),
  writeFromSpec("create_job", {
    description: "Create a new open job for a customer.",
    label: () => "Create job",
    describe: (args) =>
      Promise.resolve({
        summary:
          `Create job ${args["number"] === undefined ? "" : `${sanitise(str(args["number"]), 40)} `}${sanitise(str(args["name"]), 120)} for ${sanitise(str(args["customer"]), 120)}`.replace(
            /\s+/gu,
            " ",
          ),
        details: [],
      }),
  }),
  writeFromSpec("close_job", {
    description: "Close a job. Stock still reserved for it is released.",
    label: () => "Close job",
    describe: async (args, lookups) => ({
      summary: `Close job ${(await lookups.job(str(args["jobId"]))) ?? "unknown"}`,
      details: ["Stock still reserved for it is released."],
    }),
  }),
  writeFromSpec("assign_job", {
    description: "Assign a person to a job (find the person with list_users).",
    label: () => "Assign job",
    describe: async (args, lookups) => {
      const [user, job] = await Promise.all([
        lookups.user(str(args["userId"])),
        lookups.job(str(args["jobId"])),
      ]);
      return {
        summary: `Assign ${user ?? "an unknown person"} to job ${job ?? "unknown"}`,
        details: [],
      };
    },
  }),
  writeFromSpec("unassign_job", {
    description: "Remove a person from a job.",
    label: () => "Unassign job",
    describe: async (args, lookups) => {
      const [user, job] = await Promise.all([
        lookups.user(str(args["userId"])),
        lookups.job(str(args["jobId"])),
      ]);
      return {
        summary: `Remove ${user ?? "an unknown person"} from job ${job ?? "unknown"}`,
        details: [],
      };
    },
  }),
];

export const ASSISTANT_TOOLS: readonly AssistantTool[] = [...readTools, ...writeTools];

export const findAssistantTool = (name: string): AssistantTool | undefined =>
  ASSISTANT_TOOLS.find((tool) => tool.name === name);

/** The tools this role may use, which is also all it is told about. */
export const toolsForRole = (
  role: UserRole,
  stockCaptureEnabled: boolean = isStockCaptureEnabled(),
): readonly AssistantTool[] =>
  ASSISTANT_TOOLS.filter(
    (tool) =>
      roleHasCapability(role, tool.capability) &&
      (tool.requiresStockCapture !== true || stockCaptureEnabled),
  );

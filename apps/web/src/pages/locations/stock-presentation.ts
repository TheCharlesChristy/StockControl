import type { MapStatusSummary } from "@stockcontrol/contracts";

export type StockTone = "ok" | "low" | "empty" | "archived";

export interface StockPresentation {
  readonly tone: StockTone;
  /** Fill on the map. */
  readonly colour: string;
  /** Plain words for a stockroom, not the server's status names. */
  readonly label: string;
  /** Pill colours, chosen so the text stays readable on its own tint. */
  readonly chipBackground: string;
  readonly chipColour: string;
}

const presentations: Readonly<Record<StockTone, StockPresentation>> = {
  ok: {
    tone: "ok",
    colour: "#2E7D32",
    label: "In stock",
    chipBackground: "#E9F6ED",
    chipColour: "#1B6B34",
  },
  low: {
    tone: "low",
    colour: "#ED6C02",
    label: "Low stock",
    chipBackground: "#FFF1DC",
    chipColour: "#8A4B00",
  },
  empty: {
    tone: "empty",
    colour: "#8A97A5",
    label: "Empty",
    chipBackground: "#EEF1F4",
    chipColour: "#4D5B68",
  },
  archived: {
    tone: "archived",
    colour: "#6B7280",
    label: "Archived",
    chipBackground: "#EEF1F4",
    chipColour: "#4D5B68",
  },
};

/** What colours a shape and what its tag says. */
export const legend: readonly StockPresentation[] = [
  presentations.ok,
  presentations.low,
  presentations.empty,
];

/*
 * The server says "Out of stock" for a location holding nothing, and colours it
 * red. For a shelf that has simply not been used that is an alarm about nothing,
 * so an empty location reads "Empty" and is grey; red is left for things that
 * are actually wrong.
 */
export const presentStock = (stock: MapStatusSummary): StockPresentation => {
  switch (stock.status) {
    case "Archived":
      return presentations.archived;
    case "LowStock":
      return presentations.low;
    case "Available":
      return presentations.ok;
    default:
      return presentations.empty;
  }
};

export const kindsOfItem = (count: number): string =>
  `${String(count)} ${count === 1 ? "kind of item" : "kinds of item"}`;

/**
 * The server totals quantities as floating point, so a sum of tenths can arrive
 * as 3827.2000000000003. Stock is counted to three decimals at most.
 */
export const formatQuantity = (value: number | string): string =>
  String(Math.round(Number(value) * 1000) / 1000);

import type { MapStatusSummary } from "@stockcontrol/contracts";
import { describe, expect, it } from "vitest";

import { formatQuantity, kindsOfItem, legend, presentStock } from "./stock-presentation";

const stock = (status: MapStatusSummary["status"]): MapStatusSummary => ({
  status,
  colour: "#000000",
  text: status,
  icon: "x",
  itemCount: 0,
  quantity: "0",
  items: [],
});

describe("presentStock", () => {
  it("calls a location with nothing in it Empty and grey, not an alarm", () => {
    /* The server says "Out of stock" and colours it red; a spare shelf is not a problem. */
    const empty = presentStock(stock("OutOfStock"));
    expect(empty.label).toBe("Empty");
    expect(empty.tone).toBe("empty");
  });

  it("keeps the other states in plain words", () => {
    expect(presentStock(stock("Available")).label).toBe("In stock");
    expect(presentStock(stock("LowStock")).label).toBe("Low stock");
    expect(presentStock(stock("Archived")).label).toBe("Archived");
  });

  it("leaves archived out of the legend because archived places are not coloured by stock", () => {
    expect(legend.map((entry) => entry.tone)).toEqual(["ok", "low", "empty"]);
  });
});

describe("quantities", () => {
  it("rounds away the floating point noise in a server total", () => {
    expect(formatQuantity("3827.2000000000003")).toBe("3827.2");
    expect(formatQuantity(12)).toBe("12");
    expect(formatQuantity("0.0004")).toBe("0");
  });

  it("agrees with its count", () => {
    expect(kindsOfItem(1)).toBe("1 kind of item");
    expect(kindsOfItem(0)).toBe("0 kinds of item");
    expect(kindsOfItem(19)).toBe("19 kinds of item");
  });
});

import { describe, expect, it } from "vitest";

import { parseCsv } from "../../src/inventory/csv-parser";

describe("parseCsv", () => {
  it("keeps commas, quotes and line breaks that sit inside a quoted cell", () => {
    expect(parseCsv('Name,Note\r\n"Elbow, 15mm","He said ""ok""\nthen left"\r\n')).toEqual([
      ["Name", "Note"],
      ["Elbow, 15mm", 'He said "ok"\nthen left'],
    ]);
  });

  it("reads a semicolon file, as European spreadsheets write them", () => {
    expect(parseCsv("Name;Quantity\nTee;1,5")).toEqual([
      ["Name", "Quantity"],
      ["Tee", "1,5"],
    ]);
  });

  it("ignores the byte order mark Excel puts at the start of a UTF-8 file", () => {
    expect(parseCsv("﻿Name\nTee")[0]).toEqual(["Name"]);
  });

  it("drops blank lines, which a spreadsheet leaves at the end of a file", () => {
    expect(parseCsv("Name\nTee\n,\n\n")).toEqual([["Name"], ["Tee"]]);
  });

  it("reads a tab separated file pasted out of a spreadsheet", () => {
    expect(parseCsv("Name\tUnit\nTee\tea")).toEqual([
      ["Name", "Unit"],
      ["Tee", "ea"],
    ]);
  });
});

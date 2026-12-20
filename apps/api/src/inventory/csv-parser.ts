/**
 * A small RFC 4180 reader. Spreadsheets in the UK write commas and those in
 * much of Europe write semicolons, so the delimiter is taken from the header
 * line rather than assumed: a customer should not have to know the difference.
 */

export type CsvRecord = readonly string[];

function delimiterOf(text: string): "," | ";" | "\t" {
  const firstLine = text.split(/\r?\n/u, 1)[0] ?? "";
  const counts = {
    ",": firstLine.split(",").length,
    ";": firstLine.split(";").length,
    "\t": firstLine.split("\t").length,
  };

  if (counts[";"] > counts[","] && counts[";"] >= counts["\t"]) return ";";
  if (counts["\t"] > counts[","]) return "\t";
  return ",";
}

/** Splits text into records, honouring quotes. Blank lines are dropped. */
export function parseCsv(input: string): readonly CsvRecord[] {
  const text = input.startsWith("﻿") ? input.slice(1) : input;
  const delimiter = delimiterOf(text);
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;

  const endCell = (): void => {
    record.push(cell);
    cell = "";
  };
  const endRecord = (): void => {
    endCell();
    if (record.some((value) => value.trim().length > 0)) records.push(record);
    record = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);

    if (quoted) {
      if (char === '"' && text.charAt(index + 1) === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      endCell();
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text.charAt(index + 1) === "\n") index += 1;
      endRecord();
    } else {
      cell += char;
    }
  }

  endRecord();

  return records;
}

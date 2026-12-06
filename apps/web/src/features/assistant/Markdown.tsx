import {
  Box,
  Link,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import type { ReactElement, ReactNode } from "react";
import { Link as RouterLink } from "react-router-dom";

/*
 * Just enough Markdown for an answer about stock: paragraphs, bullet and
 * numbered lists, bold, inline code and simple tables. It builds React
 * elements and never HTML, so nothing the model writes (or an item name it
 * quotes) can inject markup or a link, and there is no dependency to keep
 * patched. Anything it does not recognise is shown as plain text.
 *
 * The one link it understands is to the Goods in page, and only to that exact
 * path, as an in-app navigation. A general link syntax would let words the
 * model copied out of a photographed note or an item name send somebody
 * anywhere; an allow-list of one page cannot.
 */

const INTERNAL_LINK = /^\[([^\]]{1,80})\]\((\/stock-capture)\)$/u;

const inline = (text: string): ReactNode[] =>
  text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]{1,80}\]\(\/stock-capture\))/u).map((part, index) => {
    const link = INTERNAL_LINK.exec(part);
    if (link !== null) {
      return (
        <Link component={RouterLink} to={link[2] ?? "/stock-capture"} key={index}>
          {link[1]}
        </Link>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <Box
          component="code"
          key={index}
          sx={{ fontFamily: "monospace", bgcolor: "action.hover", px: 0.5, borderRadius: 0.5 }}
        >
          {part.slice(1, -1)}
        </Box>
      );
    }
    return part;
  });

type Block =
  | { readonly kind: "paragraph"; readonly lines: readonly string[] }
  | { readonly kind: "list"; readonly ordered: boolean; readonly items: readonly string[] }
  | { readonly kind: "table"; readonly rows: readonly (readonly string[])[] };

const BULLET = /^\s*[-*•]\s+(.*)$/u;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/u;

const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\||\|$/gu, "")
    .split("|")
    .map((cell) => cell.trim());

const parse = (source: string): Block[] => {
  const blocks: Block[] = [];
  const lines = source.replace(/\r\n/gu, "\n").split("\n");
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (line.trim().length === 0) {
      index += 1;
    } else if (line.trim().startsWith("|")) {
      const rows: string[][] = [];
      while ((lines[index] ?? "").trim().startsWith("|")) {
        const row = cells(lines[index] ?? "");
        if (!row.every((cell) => /^:?-{2,}:?$/u.test(cell))) rows.push(row);
        index += 1;
      }
      blocks.push({ kind: "table", rows });
    } else if (BULLET.test(line) || NUMBERED.test(line)) {
      const ordered = NUMBERED.test(line);
      const items: string[] = [];
      for (;;) {
        const current = lines[index] ?? "";
        const match = (ordered ? NUMBERED : BULLET).exec(current);
        if (match === null) break;
        items.push(match[1] ?? "");
        index += 1;
      }
      blocks.push({ kind: "list", ordered, items });
    } else {
      const paragraph: string[] = [];
      while (
        index < lines.length &&
        (lines[index] ?? "").trim().length > 0 &&
        !(lines[index] ?? "").trim().startsWith("|") &&
        !BULLET.test(lines[index] ?? "") &&
        !NUMBERED.test(lines[index] ?? "")
      ) {
        paragraph.push((lines[index] ?? "").replace(/^#{1,6}\s+/u, ""));
        index += 1;
      }
      blocks.push({ kind: "paragraph", lines: paragraph });
    }
  }
  return blocks;
};

export function Markdown({ text }: { readonly text: string }): ReactElement {
  return (
    <Box sx={{ "& > :last-child": { mb: 0 }, overflowWrap: "anywhere" }}>
      {parse(text).map((block, blockIndex) => {
        if (block.kind === "list") {
          return (
            <Box
              component={block.ordered ? "ol" : "ul"}
              key={blockIndex}
              sx={{ my: 0.5, pl: 3, "& li": { mb: 0.25 } }}
            >
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{inline(item)}</li>
              ))}
            </Box>
          );
        }
        if (block.kind === "table") {
          const [head, ...body] = block.rows;
          return (
            <Box key={blockIndex} sx={{ overflowX: "auto", my: 1 }}>
              <Table size="small">
                {head !== undefined && (
                  <TableHead>
                    <TableRow>
                      {head.map((cell, cellIndex) => (
                        <TableCell key={cellIndex} sx={{ fontWeight: 700 }}>
                          {inline(cell)}
                        </TableCell>
                      ))}
                    </TableRow>
                  </TableHead>
                )}
                <TableBody>
                  {body.map((row, rowIndex) => (
                    <TableRow key={rowIndex}>
                      {row.map((cell, cellIndex) => (
                        <TableCell key={cellIndex}>{inline(cell)}</TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          );
        }
        return (
          <Typography key={blockIndex} sx={{ mb: 1, whiteSpace: "pre-wrap" }}>
            {inline(block.lines.join("\n"))}
          </Typography>
        );
      })}
    </Box>
  );
}

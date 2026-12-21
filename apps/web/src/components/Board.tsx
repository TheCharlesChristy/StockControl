import { Box, Chip, Paper, Stack, Typography } from "@mui/material";
import type { ReactElement, ReactNode } from "react";

/**
 * A row of columns on one sheet, with a dashed line between neighbours so each
 * column reads as its own place. The lines come from where a column lands in
 * the grid, not from which column it is, so they stay right when the columns
 * stack on a phone or wrap into two rows on a narrow desktop.
 */
export function Board({
  columns,
  children,
}: {
  /** Three fit side by side on a tablet; four need a wide desktop and pair up before that. */
  readonly columns: 3 | 4;
  readonly children: ReactNode;
}): ReactElement {
  const wideAt = columns === 3 ? "md" : "xl";
  const across = `repeat(${String(columns)}, minmax(0, 1fr))`;

  /*
   * Every breakpoint is written as a media query of its own rather than as a
   * responsive value: MUI merges the two into one query and drops the columns.
   * The doubled `&&` lets a wider screen's rule beat the narrow default above
   * it, which emotion writes after the media queries.
   */
  return (
    <Paper
      variant="outlined"
      sx={(theme) => ({
        display: "grid",
        alignItems: "start",
        bgcolor: "background.default",
        overflow: "hidden",
        gridTemplateColumns: "minmax(0, 1fr)",
        "& > section": {
          p: 2,
          minWidth: 0,
          borderWidth: 0,
          borderStyle: "dashed",
          borderColor: "divider",
        },
        "& > section:nth-of-type(n+2)": { borderTopWidth: 1 },
        ...(columns === 4
          ? {
              [theme.breakpoints.up("md")]: {
                gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                "&& > section:nth-of-type(n+2)": { borderTopWidth: 0 },
                "&& > section:nth-of-type(n+3)": { borderTopWidth: 1 },
                "&& > section:nth-of-type(2n)": { borderLeftWidth: 1 },
              },
            }
          : {}),
        [theme.breakpoints.up(wideAt)]: {
          gridTemplateColumns: across,
          "&& > section:nth-of-type(n+2)": { borderTopWidth: 0, borderLeftWidth: 1 },
        },
      })}
    >
      {children}
    </Paper>
  );
}

export function BoardColumn({
  title,
  count,
  empty,
  children,
}: {
  readonly title: string;
  readonly count: number;
  readonly empty: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Box component="section" aria-label={title}>
      <Stack spacing={1.5}>
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between" }}>
          <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 800 }}>
            {title}
          </Typography>
          <Chip size="small" label={count} color={count > 0 ? "primary" : "default"} />
        </Stack>
        {count === 0 ? <Typography color="text.secondary">{empty}</Typography> : children}
      </Stack>
    </Box>
  );
}

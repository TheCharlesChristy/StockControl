import { Box, Stack, Typography } from "@mui/material";
import type { ReactElement, ReactNode } from "react";

import { colours } from "../theme";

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
  /** Three fit side by side on a tablet; four need a desktop and pair up before that. */
  readonly columns: 3 | 4;
  readonly children: ReactNode;
}): ReactElement {
  const wideAt = columns === 3 ? "md" : "lg";
  const across = `repeat(${String(columns)}, minmax(0, 1fr))`;

  /*
   * Every breakpoint is written as a media query of its own rather than as a
   * responsive value: MUI merges the two into one query and drops the columns.
   * The doubled `&&` lets a wider screen's rule beat the narrow default above
   * it, which emotion writes after the media queries.
   */
  return (
    <Box
      sx={(theme) => ({
        display: "grid",
        borderRadius: "12px",
        bgcolor: colours.wash,
        border: `1px solid ${colours.line}`,
        overflow: "hidden",
        py: { xs: 0, md: 1 },
        gridTemplateColumns: "minmax(0, 1fr)",
        "& > section": {
          p: 2,
          minWidth: 0,
          borderWidth: 0,
          borderStyle: "dashed",
          borderColor: "#B4BECD",
        },
        "& > section:nth-of-type(n+2)": { borderTopWidth: 2 },
        ...(columns === 4
          ? {
              [theme.breakpoints.up("md")]: {
                gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                "&& > section:nth-of-type(n+2)": { borderTopWidth: 0 },
                "&& > section:nth-of-type(n+3)": { borderTopWidth: 2 },
                "&& > section:nth-of-type(2n)": { borderLeftWidth: 2 },
              },
            }
          : {}),
        [theme.breakpoints.up(wideAt)]: {
          gridTemplateColumns: across,
          "&& > section:nth-of-type(n+2)": { borderTopWidth: 0, borderLeftWidth: 2 },
        },
      })}
    >
      {children}
    </Box>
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
          <Typography component="h2" sx={{ fontSize: "1.125rem", fontWeight: 700 }}>
            {title}
          </Typography>
          <Box
            component="span"
            sx={{
              minWidth: 28,
              px: 0.75,
              borderRadius: "14px",
              bgcolor: "primary.main",
              color: "#FFFFFF",
              fontWeight: 700,
              lineHeight: "28px",
              textAlign: "center",
            }}
          >
            {count}
          </Box>
        </Stack>
        {count === 0 ? <Typography color="text.secondary">{empty}</Typography> : children}
      </Stack>
    </Box>
  );
}

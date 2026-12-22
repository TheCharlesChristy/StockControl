import { Box, Link, Typography } from "@mui/material";
import type { ReactElement, ReactNode } from "react";
import { Link as RouterLink } from "react-router-dom";

import { colours, panel } from "../theme";

/** The figure at the end of a row, with the word that says what it counts. */
export function RowFigure({
  value,
  label,
}: {
  readonly value: string;
  readonly label?: ReactNode;
}): ReactElement {
  return (
    <Box sx={{ flex: "none", minWidth: 56, textAlign: "right" }}>
      <Typography
        component="span"
        sx={{ display: "block", fontSize: "1.5rem", fontWeight: 700, lineHeight: 1.1 }}
      >
        {value}
      </Typography>
      {typeof label === "string" ? (
        <Typography component="span" variant="body2" color="text.secondary">
          {label}
        </Typography>
      ) : (
        label
      )}
    </Box>
  );
}

/**
 * One line of a list: what it is, a little about it, and one figure or button.
 * The whole line is the link, because a thumb should not have to find the word.
 */
export function ListRow({
  to,
  title,
  children,
  end,
}: {
  readonly to?: string;
  readonly title: ReactNode;
  readonly children?: ReactNode;
  readonly end?: ReactNode;
}): ReactElement {
  const inner = (
    <>
      <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 0.5 }}>
        <Typography
          component="span"
          sx={{
            fontSize: "1.0625rem",
            fontWeight: 700,
            lineHeight: 1.3,
            ...(to === undefined ? {} : { color: "primary.main" }),
          }}
        >
          {title}
        </Typography>
        {children}
      </Box>
      {end}
    </>
  );
  const rowSx = {
    display: "flex",
    alignItems: "center",
    gap: 1.75,
    px: 2,
    py: 1.5,
    fontWeight: 400,
  } as const;

  return (
    <Box
      component="li"
      sx={{ borderBottom: `1px solid ${colours.line}`, "&:last-of-type": { borderBottom: 0 } }}
    >
      {to === undefined ? (
        <Box sx={rowSx}>{inner}</Box>
      ) : (
        <Link
          component={RouterLink}
          to={to}
          underline="none"
          color="inherit"
          sx={{ ...rowSx, "&:hover": { bgcolor: colours.selected } }}
        >
          {inner}
        </Link>
      )}
    </Box>
  );
}

/** Not a second edge where the list already sits in a panel of its own. */
export const listPanelSx = {
  ...panel,
  overflow: "hidden",
  listStyle: "none",
  m: 0,
  p: 0,
  ".MuiPaper-root &": { border: 0, borderRadius: 0 },
} as const;

/** A section that starts closed, drawn as a panel of its own so it reads as something to open. */
export const foldedPanelSx = {
  ...panel,
  mt: 1.25,
  "&&": { borderRadius: "12px" },
  "&::before": { display: "none" },
} as const;

export function RowList({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Box component="ul" aria-label={label} sx={listPanelSx}>
      {children}
    </Box>
  );
}

/** The heading of one part of a page, with whatever goes with all of it. */
export function SectionHeading({
  title,
  action,
}: {
  readonly title: ReactNode;
  readonly action?: ReactNode;
}): ReactElement {
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 2,
        minHeight: 44,
        mb: 0.75,
      }}
    >
      <Typography variant="h3" component="h2">
        {title}
      </Typography>
      {action}
    </Box>
  );
}

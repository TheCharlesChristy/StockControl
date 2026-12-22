import { Box } from "@mui/material";
import type { StoreHoldingView } from "@stockcontrol/contracts";
import type { ReactElement } from "react";

import { colours } from "../theme";

/**
 * A place, drawn the way it is on the shelf: a white label in a blue edge.
 * It is the only thing in the app that looks like this, so "where is it" can be
 * found by eye on any page before anything has been read.
 */
export function ShelfLabel({
  code,
  size = "medium",
}: {
  readonly code: string;
  readonly size?: "medium" | "large";
}): ReactElement {
  return (
    <Box
      component="span"
      sx={{
        display: "inline-block",
        maxWidth: "100%",
        overflow: "hidden",
        textOverflow: "ellipsis",
        boxSizing: "border-box",
        verticalAlign: "middle",
        border: `1.5px solid ${colours.blue}`,
        borderRadius: "3px",
        bgcolor: "#FFFFFF",
        color: colours.blue,
        fontWeight: 700,
        whiteSpace: "nowrap",
        /* One width for all but the longest codes, so a column of them lines up. */
        textAlign: "center",
        minWidth: size === "large" ? 112 : 88,
        ...(size === "large"
          ? { fontSize: "1.1875rem", lineHeight: "26px", px: 1.25 }
          : { fontSize: "0.9375rem", lineHeight: "21px", px: 0.875 }),
      }}
    >
      {code}
    </Box>
  );
}

/**
 * Where to fetch a part from: the fullest shelves first, and a count of the
 * rest. A row has room for one or two; the part's own page lists them all.
 */
export function StoreLabels({
  stores = [],
  show = 1,
}: {
  readonly stores?: readonly StoreHoldingView[] | undefined;
  readonly show?: number;
}): ReactElement | null {
  if (stores.length === 0) return null;
  const more = stores.length - show;

  return (
    <Box
      component="span"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.75,
        maxWidth: "100%",
        color: colours.mute,
        fontSize: "0.9375rem",
      }}
    >
      {stores.slice(0, show).map((store) => (
        <ShelfLabel key={store.locationId} code={store.code} />
      ))}
      {more > 0 && (
        <span
          title={stores
            .slice(show)
            .map((store) => store.code)
            .join(", ")}
        >
          +{more}
        </span>
      )}
    </Box>
  );
}

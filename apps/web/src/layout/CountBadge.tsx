import { Box } from "@mui/material";
import type { ReactElement } from "react";

import { colours } from "../theme";

/** How many things are waiting for somebody. Amber, because amber always means that. */
export function CountBadge({
  count,
  label,
}: {
  readonly count: number;
  /** Left out where the control it sits in already says the number in its name. */
  readonly label?: string;
}): ReactElement {
  return (
    <Box
      component="span"
      {...(label === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": label })}
      sx={{
        flex: "none",
        minWidth: 20,
        px: 0.5,
        boxSizing: "border-box",
        borderRadius: "10px",
        bgcolor: colours.amber,
        color: colours.ink,
        fontSize: "0.875rem",
        fontWeight: 700,
        lineHeight: "20px",
        textAlign: "center",
      }}
    >
      {count}
    </Box>
  );
}

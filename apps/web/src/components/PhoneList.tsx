import { Box } from "@mui/material";
import type { ReactElement, ReactNode } from "react";

import { listPanelSx } from "./Rows";

/**
 * The phone stand-in for a table body: a plain list, one card-like row per
 * record, on the same white panel the table would have.
 */
export function PhoneList({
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

export function PhoneListItem({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <Box
      component="li"
      sx={{ borderTop: 1, borderColor: "divider", "&:first-of-type": { borderTop: 0 } }}
    >
      {children}
    </Box>
  );
}

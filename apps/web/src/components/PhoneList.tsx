import { Box } from "@mui/material";
import type { ReactElement, ReactNode } from "react";

/**
 * The phone stand-in for a table body: a plain list, one card-like row per
 * record, meant to sit inside the same outlined paper the table sat in.
 */
export function PhoneList({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Box component="ul" aria-label={label} sx={{ listStyle: "none", m: 0, p: 0 }}>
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

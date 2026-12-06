import { useMediaQuery, useTheme } from "@mui/material";

/**
 * True on a phone-width screen, where a wide table is replaced by a list of
 * cards. A table squeezed into 360px either hides the figure someone came for
 * or scrolls sideways with nothing to say it does; a card has room to put the
 * name first and the numbers beside it.
 */
export function usePhone(): boolean {
  const theme = useTheme();
  return useMediaQuery(theme.breakpoints.down("sm"));
}

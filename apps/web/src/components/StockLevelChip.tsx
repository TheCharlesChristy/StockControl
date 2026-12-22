import { Chip, type ChipProps } from "@mui/material";
import type { ItemSummaryView } from "@stockcontrol/contracts";
import type { ReactElement } from "react";

/**
 * Marks a part that is short, always beside the number that is left, and only
 * when the item has a low-stock level and has fallen below it. A catalogue that has just
 * been imported has no stock yet and would otherwise be a wall of warnings.
 */
export function StockLevelChip({
  item,
  sx,
}: {
  readonly item: Pick<ItemSummaryView, "belowThreshold" | "available">;
  readonly sx?: ChipProps["sx"];
}): ReactElement | null {
  if (!item.belowThreshold) {
    return null;
  }

  const none = Number(item.available) <= 0;

  return (
    <Chip
      label={none ? "None left" : "Low"}
      size="small"
      color={none ? "error" : "warning"}
      {...(sx === undefined ? {} : { sx })}
    />
  );
}

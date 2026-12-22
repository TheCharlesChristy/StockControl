import { Box, Typography } from "@mui/material";
import type { VanLineView } from "@stockcontrol/contracts";
import type { ReactElement } from "react";

import { formatAmount } from "../../components/DataStates";
import { ListRow, RowList } from "../../components/Rows";
import { colours } from "../../theme";

/** How full the van is of one part. Drawn for a glance; the words beside it carry the figures. */
function LevelBar({ line }: { readonly line: VanLineView }): ReactElement | null {
  if (line.level === null || Number(line.level) <= 0) return null;
  const share = Math.min(1, Number(line.quantity) / Number(line.level));

  return (
    <Box
      component="span"
      aria-hidden="true"
      sx={{
        display: "block",
        height: 8,
        borderRadius: "2px",
        overflow: "hidden",
        bgcolor: colours.wash,
        boxShadow: `inset 0 0 0 1px ${colours.edge}`,
      }}
    >
      <Box
        component="span"
        sx={{
          display: "block",
          height: "100%",
          width: `${String(share * 100)}%`,
          bgcolor: colours.blue,
        }}
      />
    </Box>
  );
}

/**
 * What a van holds against what it should hold: "6 of 10 m", and a bar that is
 * as full as the van is. The same on a phone and a desktop, because it is read
 * stood at the van as often as it is read in the office.
 */
export function VanLines({
  lines,
  label,
}: {
  readonly lines: readonly VanLineView[];
  readonly label: string;
}): ReactElement {
  return (
    <RowList label={label}>
      {lines.map((line) => (
        <ListRow
          key={line.itemId}
          to={`/inventory/${line.itemId}`}
          title={
            <Box
              component="span"
              sx={{
                display: "flex",
                alignItems: "baseline",
                justifyContent: "space-between",
                gap: 2,
              }}
            >
              <span>{line.itemName}</span>
              <Typography
                component="span"
                color="text.secondary"
                sx={{ flex: "none", whiteSpace: "nowrap" }}
              >
                <Box
                  component="span"
                  sx={{ fontSize: "1.25rem", fontWeight: 700, color: "text.primary" }}
                >
                  {formatAmount(line.quantity, line.level === null ? line.unit : undefined)}
                </Box>
                {line.level !== null && ` of ${formatAmount(line.level, line.unit)}`}
              </Typography>
            </Box>
          }
        >
          <LevelBar line={line} />
        </ListRow>
      ))}
    </RowList>
  );
}

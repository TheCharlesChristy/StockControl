import ViewListOutlined from "@mui/icons-material/ViewListOutlined";
import ViewWeekOutlined from "@mui/icons-material/ViewWeekOutlined";
import { ToggleButton, ToggleButtonGroup } from "@mui/material";
import type { ReactElement } from "react";

import { usePhone } from "./usePhone";

export type ListView = "list" | "board";

/**
 * Switches a page between its list and its board. The choice lives in the
 * address (`?view=board`) so a link opens the right one and a reload keeps it.
 */
export function ViewToggle({
  value,
  onChange,
  label,
}: {
  readonly value: ListView;
  readonly onChange: (next: ListView) => void;
  readonly label: string;
}): ReactElement {
  const phone = usePhone();

  return (
    <ToggleButtonGroup
      exclusive
      size="small"
      value={value}
      onChange={(_event, next: ListView | null) => {
        if (next !== null) onChange(next);
      }}
      aria-label={label}
    >
      {phone
        ? [
            <ToggleButton key="list" value="list" aria-label="List" sx={{ px: 1 }}>
              <ViewListOutlined />
            </ToggleButton>,
            <ToggleButton key="board" value="board" aria-label="Board" sx={{ px: 1 }}>
              <ViewWeekOutlined />
            </ToggleButton>,
          ]
        : [
            <ToggleButton key="list" value="list">
              List
            </ToggleButton>,
            <ToggleButton key="board" value="board">
              Board
            </ToggleButton>,
          ]}
    </ToggleButtonGroup>
  );
}

export function viewFrom(params: URLSearchParams): ListView {
  return params.get("view") === "board" ? "board" : "list";
}

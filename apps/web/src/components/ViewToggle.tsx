import { ToggleButton, ToggleButtonGroup } from "@mui/material";
import type { ReactElement } from "react";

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
      <ToggleButton value="list">List</ToggleButton>
      <ToggleButton value="board">Board</ToggleButton>
    </ToggleButtonGroup>
  );
}

export function viewFrom(params: URLSearchParams): ListView {
  return params.get("view") === "board" ? "board" : "list";
}

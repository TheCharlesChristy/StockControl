import MoreHorizRounded from "@mui/icons-material/MoreHorizRounded";
import { IconButton, Menu, MenuItem } from "@mui/material";
import type { UsageControl } from "@stockcontrol/contracts";
import { useState, type ReactElement } from "react";

export interface LineMenuEntry {
  readonly key: string;
  readonly text: string;
  readonly track?: UsageControl;
  readonly run: () => void;
}

/**
 * Taking stock to site is what nearly every visit to a line is for. Everything
 * else sits behind this menu, which keeps buttons from competing on every row.
 */
export function LineMenu({
  label,
  entries,
}: {
  readonly label: string;
  readonly entries: readonly LineMenuEntry[];
}): ReactElement | null {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  if (entries.length === 0) {
    return null;
  }

  return (
    <>
      <IconButton
        aria-label={`More for ${label}`}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        sx={{ minHeight: 44, minWidth: 44 }}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <MoreHorizRounded />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        {entries.map((entry) => (
          <MenuItem
            key={entry.key}
            data-track={entry.track}
            onClick={() => {
              setAnchor(null);
              entry.run();
            }}
          >
            {entry.text}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

import { MenuItem, TextField } from "@mui/material";
import { activityLogWindows, type ActivityLogWindow } from "@stockcontrol/contracts";
import type { ReactElement } from "react";
import { useSearchParams } from "react-router-dom";

/** The window lives in the URL, like every other filter on Activity, so a tab remembers it. */
export function useWindowDays(fallback: ActivityLogWindow): ActivityLogWindow {
  const [params] = useSearchParams();
  const raw = Number(params.get("days"));
  return activityLogWindows.find((candidate) => candidate === raw) ?? fallback;
}

export function WindowPicker({ value }: { readonly value: ActivityLogWindow }): ReactElement {
  const [, setParams] = useSearchParams();

  return (
    <TextField
      select
      size="small"
      label="Time"
      value={value}
      onChange={(event) =>
        setParams(
          (current) => {
            const next = new URLSearchParams(current);
            next.set("days", event.target.value);
            next.delete("page");
            return next;
          },
          { replace: true },
        )
      }
      sx={{ minWidth: 160 }}
    >
      {activityLogWindows.map((days) => (
        <MenuItem key={days} value={days}>
          Last {days} days
        </MenuItem>
      ))}
    </TextField>
  );
}

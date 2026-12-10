import { Box, Paper, Typography } from "@mui/material";
import type { ReactElement } from "react";

import { useApi, useResource } from "../../api/ApiContext";
import { EmptyState, ErrorState, LoadingRows, PageHeader } from "../../components/DataStates";
import { useWindowDays, WindowPicker } from "./WindowPicker";

function Bar({
  label,
  value,
  max,
}: {
  readonly label: string;
  readonly value: number;
  readonly max: number;
}): ReactElement {
  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: { xs: "110px 1fr 48px", sm: "160px 1fr 56px" },
        gap: 1,
        alignItems: "center",
        my: 0.75,
      }}
    >
      <Typography variant="body2" sx={{ textTransform: "capitalize" }}>
        {label.replaceAll("-", " ")}
      </Typography>
      <Box sx={{ bgcolor: "action.hover", borderRadius: 1, height: 14 }}>
        <Box
          aria-hidden
          sx={{
            bgcolor: "primary.main",
            borderRadius: 1,
            height: 14,
            width: `${max === 0 ? 0 : (value / max) * 100}%`,
          }}
        />
      </Box>
      <Typography variant="body2" align="right">
        {value.toLocaleString()}
      </Typography>
    </Box>
  );
}

const percent = (value: number | null): string => (value === null ? "No data yet" : `${value}%`);

/**
 * Team totals only. There is no field on the response that names a person, so
 * there is nothing here to rank anybody by, however the screen is changed.
 */
export function UsageTab(): ReactElement {
  const api = useApi();
  const days = useWindowDays(30);
  const usage = useResource((signal) => api.getActivityUsage(days, signal));
  const data = usage.data;
  const busiest = Math.max(1, ...(data?.perDay.map((day) => day.count) ?? [0]));
  const topFeature = Math.max(1, ...(data?.features.map((feature) => feature.count) ?? [0]));

  return (
    <Box>
      <PageHeader
        eyebrow="Admin"
        title="Usage"
        description="How the app is used by the whole team. By design there is no per-person ranking, no most-active list and no time-on-screen measure."
        actions={<WindowPicker value={days} />}
      />
      {usage.status === "error" && usage.error !== undefined && (
        <ErrorState error={usage.error} onRetry={usage.reload} />
      )}
      {usage.status === "loading" && data === undefined && <LoadingRows rows={6} />}
      {data !== undefined && data.perDay.length === 0 && (
        <EmptyState
          title="Nothing to total yet"
          description="Use appears here once changes are made."
        />
      )}
      {data !== undefined && data.perDay.length > 0 && (
        <>
          <Paper variant="outlined" sx={{ p: 2, mb: 2.5 }}>
            <Typography variant="h4" component="h2">
              Changes per day
            </Typography>
            <Box
              role="img"
              aria-label={`Changes made each day over the last ${days} days. The busiest day had ${busiest}.`}
              sx={{ display: "flex", alignItems: "flex-end", gap: "3px", height: 130, mt: 1.5 }}
            >
              {data.perDay.map((day) => (
                <Box
                  key={day.day}
                  title={`${day.day}: ${day.count}`}
                  sx={{
                    flex: 1,
                    minWidth: 2,
                    bgcolor: "primary.main",
                    borderRadius: "3px 3px 0 0",
                    height: `${Math.max(2, (day.count / busiest) * 100)}%`,
                  }}
                />
              ))}
            </Box>
          </Paper>
          <Box
            sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2.5 }}
          >
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="h4" component="h2">
                What gets used
              </Typography>
              {data.features.map((feature) => (
                <Bar
                  key={feature.label}
                  label={feature.label}
                  value={feature.count}
                  max={topFeature}
                />
              ))}
            </Paper>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="h4" component="h2">
                How people get in
              </Typography>
              <Typography sx={{ mt: 1 }}>
                Signed in from a phone: <strong>{percent(data.phonePercent)}</strong>
              </Typography>
              <Typography sx={{ mt: 1 }}>
                Sign-in attempts that failed: <strong>{percent(data.failedSignInPercent)}</strong>
              </Typography>
              <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2 }}>
                Counted from sign-ins, which are kept for 90 days.
              </Typography>
            </Paper>
          </Box>
        </>
      )}
    </Box>
  );
}

import { Box, Paper, Typography } from "@mui/material";
import type { ReactElement } from "react";

import { useApi, useResource } from "../../api/ApiContext";
import { EmptyState, ErrorState, LoadingRows } from "../../components/DataStates";
import { useWindowDays, WindowPicker } from "./WindowPicker";
import { PageActions } from "../../layout/PageChrome";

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

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The API only returns days that had changes, so a quiet week would otherwise
 * draw as a few fat bars side by side with nothing to say they are days apart.
 * Days are UTC because that is how the server groups them.
 */
export function fillDays(
  perDay: readonly { readonly day: string; readonly count: number }[],
  days: number,
  now: Date,
): { readonly day: string; readonly count: number }[] {
  const counts = new Map(perDay.map((entry) => [entry.day, entry.count]));
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: days }, (_, index) => {
    const day = new Date(todayUtc - (days - 1 - index) * DAY_MS).toISOString().slice(0, 10);
    return { day, count: counts.get(day) ?? 0 };
  });
}

const shortDate = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

function ChangesChart({
  days,
  perDay,
}: {
  readonly days: number;
  readonly perDay: readonly { readonly day: string; readonly count: number }[];
}): ReactElement {
  const series = fillDays(perDay, days, new Date());
  const busiest = Math.max(1, ...series.map((entry) => entry.count));
  const first = series[0]?.day ?? "";
  const last = series[series.length - 1]?.day ?? "";
  const middle = series[Math.floor(series.length / 2)]?.day ?? "";

  return (
    <Box
      role="img"
      aria-label={`Changes made each day over the last ${days} days. The busiest day had ${busiest}.`}
      sx={{ mt: 1.5 }}
    >
      <Box sx={{ display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 1 }}>
        <Box
          sx={{ display: "flex", flexDirection: "column", justifyContent: "space-between", py: 0 }}
        >
          <Typography variant="caption" color="text.secondary" align="right">
            {busiest.toLocaleString()}
          </Typography>
          <Typography variant="caption" color="text.secondary" align="right">
            0
          </Typography>
        </Box>
        <Box
          sx={{
            display: "flex",
            alignItems: "flex-end",
            gap: days > 30 ? "1px" : "2px",
            height: 130,
            borderBottom: 1,
            borderLeft: 1,
            borderColor: "divider",
            px: "2px",
            backgroundImage: (theme) =>
              `linear-gradient(${theme.palette.divider} 1px, transparent 1px)`,
            backgroundSize: "100% 50%",
          }}
        >
          {series.map((entry) => (
            <Box
              key={entry.day}
              title={`${shortDate(entry.day)}: ${entry.count.toLocaleString()}`}
              sx={{
                flex: 1,
                minWidth: "1px",
                bgcolor: "primary.main",
                borderRadius: "2px 2px 0 0",
                height: entry.count === 0 ? 0 : `${Math.max(2, (entry.count / busiest) * 100)}%`,
              }}
            />
          ))}
        </Box>
        <span />
        <Box sx={{ display: "flex", justifyContent: "space-between", mt: 0.5 }}>
          {[first, middle, last].map((day, index) => (
            <Typography key={index} variant="caption" color="text.secondary">
              {shortDate(day)}
            </Typography>
          ))}
        </Box>
      </Box>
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
  const topFeature = Math.max(1, ...(data?.features.map((feature) => feature.count) ?? [0]));

  return (
    <Box>
      <PageActions>
        <WindowPicker value={days} />
      </PageActions>
      <Typography color="text.secondary" sx={{ mb: 2.5, maxWidth: 720 }}>
        How much the team uses the app, as a whole. It never ranks people or measures time on
        screen.
      </Typography>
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
            <ChangesChart days={days} perDay={data.perDay} />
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

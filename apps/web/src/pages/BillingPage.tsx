import AutorenewRounded from "@mui/icons-material/AutorenewRounded";
import CheckCircleOutlineRounded from "@mui/icons-material/CheckCircleOutlineRounded";
import InfoOutlined from "@mui/icons-material/InfoOutlined";
import WarningAmberRounded from "@mui/icons-material/WarningAmberRounded";
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Chip,
  CircularProgress,
  Collapse,
  Paper,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import type {
  AiBillingView,
  BillingAiResponse,
  BillingRailwayResponse,
  BillingWindow,
  DailyCostPoint,
  RailwayBillingView,
} from "@stockcontrol/contracts";
import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from "react";

import { useApi } from "../api/ApiContext";
import { ErrorState, PageHeader, StatTile, StatTileGrid } from "../components/DataStates";
import { DailyColumns, Legend, MonthStackChart, SERIES } from "../features/billing/BillingCharts";
import { formatCount, formatDay, formatUsd } from "../features/billing/format";
import {
  HISTORY_DAYS,
  MIN_HISTORY_DAYS,
  SIMULATIONS,
  mergeDaily,
  projectMonth,
  type DayCost,
  type MonthProjection,
} from "../features/billing/projection";
import { useBillingSection } from "../features/billing/useBillingSection";

const DAY_MS = 86_400_000;

function Panel({
  title,
  caption,
  status,
  busy = false,
  children,
}: {
  readonly title: string;
  readonly caption?: ReactNode;
  /** When these figures are from, and whether newer ones are on the way. */
  readonly status?: ReactNode;
  readonly busy?: boolean;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Paper
      component="section"
      variant="outlined"
      aria-label={title}
      aria-busy={busy}
      sx={{ p: { xs: 2, sm: 3 } }}
    >
      <Stack direction="row" spacing={1.5} alignItems="center" useFlexGap flexWrap="wrap">
        <Typography component="h2" variant="h4">
          {title}
        </Typography>
        {status}
      </Stack>
      {caption !== undefined && (
        <Typography color="text.secondary" sx={{ mt: 0.5, mb: 1.5 }}>
          {caption}
        </Typography>
      )}
      {children}
    </Paper>
  );
}

/** Every chart has a table of the same figures, for screen readers and for exact values. */
function WithDetails({
  label,
  table,
  children,
}: {
  readonly label: string;
  readonly table: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <Box>
      {children}
      <Button
        size="small"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        sx={{ mt: 1 }}
      >
        {open ? `Hide ${label} table` : `Show ${label} as a table`}
      </Button>
      <Collapse in={open} unmountOnExit>
        {table}
      </Collapse>
    </Box>
  );
}

function DailyTable({ days }: { readonly days: readonly DayCost[] }): ReactElement {
  return (
    <TableContainer sx={{ maxHeight: 320 }}>
      <Table size="small" stickyHeader>
        <caption style={{ position: "absolute", left: -9999 }}>Hosting and AI cost per day</caption>
        <TableHead>
          <TableRow>
            <TableCell>Day</TableCell>
            <TableCell align="right">Hosting + AI</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {[...days].reverse().map((day) => (
            <TableRow key={day.date}>
              <TableCell>
                {formatDay(day.date)}
                {day.partial ? " (today, so far)" : ""}
              </TableCell>
              <TableCell align="right">{formatUsd(day.hostingUsd + day.aiUsd)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function MonthTable({ projection }: { readonly projection: MonthProjection }): ReactElement {
  const { days, todayIndex, forecast } = projection;
  return (
    <TableContainer sx={{ maxHeight: 320 }}>
      <Table
        size="small"
        stickyHeader
        // Four columns must fit a phone without the Total running off the edge.
        sx={{ "& th, & td": { px: { xs: 0.75, sm: 2 } } }}
      >
        <caption style={{ position: "absolute", left: -9999 }}>
          Hosting and AI cost added up across the month
        </caption>
        <TableHead>
          <TableRow>
            <TableCell>Day</TableCell>
            <TableCell align="right">Hosting</TableCell>
            <TableCell align="right">AI</TableCell>
            <TableCell align="right">Total</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {days.map((day, index) => {
            const past = index <= todayIndex;
            const step = index - todayIndex - 1;
            if (!past && forecast === null) {
              return null;
            }
            const hosting = past
              ? (projection.actualHostingUsd[index] ?? 0)
              : (forecast?.expectedHostingUsd[step] ?? 0);
            const ai = past
              ? (projection.actualAiUsd[index] ?? 0)
              : (forecast?.expectedAiUsd[step] ?? 0);
            return (
              <TableRow key={day} sx={past ? undefined : { color: "text.secondary" }}>
                <TableCell>
                  {formatDay(day)}
                  {index === todayIndex ? " (today)" : past ? "" : " (expected)"}
                </TableCell>
                <TableCell align="right">{formatUsd(hosting)}</TableCell>
                <TableCell align="right">{formatUsd(ai)}</TableCell>
                <TableCell align="right">{formatUsd(hosting + ai)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function HowItWorks({ historyDays }: { readonly historyDays: number }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <Box sx={{ mt: 1 }}>
      <Button size="small" onClick={() => setOpen((current) => !current)} aria-expanded={open}>
        How the forecast works
      </Button>
      <Collapse in={open} unmountOnExit>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, maxWidth: 720 }}>
          It looks at the last {formatCount(HISTORY_DAYS)} finished days of real hosting and AI cost
          {historyDays < HISTORY_DAYS ? ` (only ${formatCount(historyDays)} so far)` : ""}, then
          plays the rest of the month out {formatCount(SIMULATIONS)} times. Each time, every day
          still to come is a randomly picked past day, with that day's hosting and AI kept together.
          The dashed line is the average of those months, and the shaded band is where 8 in 10 of
          them finished. AI use is uneven, because it only costs when someone presses a button, so
          the band is wider when it has been. It does not try to spot growth or a weekly pattern.
          With fewer than {formatCount(MIN_HISTORY_DAYS)} finished days it says there is too little
          to go on instead of drawing a band.
        </Typography>
      </Collapse>
    </Box>
  );
}

function PanelSkeleton(): ReactElement {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
      <Skeleton variant="text" width={220} height={32} />
      <Skeleton variant="text" width="70%" />
      <Skeleton variant="rounded" height={200} sx={{ mt: 1.5 }} />
    </Paper>
  );
}

function useElapsedSeconds(): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => {
      setSeconds(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return (): void => {
      clearInterval(timer);
    };
  }, []);
  return seconds;
}

/**
 * Railway is another company's server and can take a while, so the wait says
 * what is being waited for, and says more as it goes on, rather than leaving a
 * spinner that could mean anything.
 */
function ChartsWaiting(): ReactElement {
  const seconds = useElapsedSeconds();
  const message =
    seconds < 5
      ? "Asking Railway for this month's usage…"
      : seconds < 30
        ? "Still waiting on Railway. The very first time can take a minute."
        : "Railway is taking longer than usual. Nothing is wrong with the page; it is still waiting.";
  return (
    <Stack spacing={2.5} role="status" aria-live="polite" aria-label="Loading costs">
      <Stack direction="row" spacing={1.5} alignItems="center">
        <CircularProgress size={18} aria-hidden />
        <Typography color="text.secondary">{message}</Typography>
      </Stack>
      <PanelSkeleton />
      <PanelSkeleton />
    </Stack>
  );
}

const timeOfDay = (iso: string): string => {
  const when = new Date(iso);
  const time = when.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  // Figures saved before a restart can be days old, and a bare time would pass them off as today's.
  return when.toDateString() === new Date().toDateString()
    ? time
    : `${when.toLocaleDateString(undefined, { day: "numeric", month: "short" })}, ${time}`;
};

function Freshness({
  at,
  updating,
}: {
  readonly at: string;
  readonly updating: boolean;
}): ReactElement {
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <Typography variant="body2" color="text.secondary">
        Figures from {timeOfDay(at)}
      </Typography>
      {updating && (
        <Chip
          size="small"
          variant="outlined"
          label="Updating…"
          icon={<CircularProgress size={12} aria-hidden />}
        />
      )}
    </Stack>
  );
}

const money = (value: number | null): string => (value === null ? "Not known" : formatUsd(value));

const aiPointsOf = (ai: AiBillingView | undefined): readonly DailyCostPoint[] | null =>
  ai === undefined || ai.state === "unavailable" ? null : ai.state === "idle" ? [] : ai.daily;
const hostingPointsOf = (
  railway: RailwayBillingView | undefined,
): readonly DailyCostPoint[] | null => (railway?.state === "ready" ? railway.daily : null);

/** What a series spent this calendar month, up to and including today. */
const monthToDate = (points: readonly DailyCostPoint[] | null, today: string): number | null =>
  points === null
    ? null
    : points
        .filter((point) => point.date.slice(0, 7) === today.slice(0, 7) && point.date <= today)
        .reduce((sum, point) => sum + point.costUsd, 0);

/** The part of the UTC day that has gone by when the figures were read. */
function fractionOfDay(iso: string): number {
  const read = new Date(iso).getTime();
  return Math.min(1, Math.max(0, (read % DAY_MS) / DAY_MS));
}

function RailwayProblem({
  railway,
  onRetry,
}: {
  readonly railway: Exclude<RailwayBillingView, { state: "ready" | "loading" }>;
  readonly onRetry: () => void;
}): ReactElement {
  if (railway.state === "not-configured") {
    return (
      <Alert severity="info" icon={<InfoOutlined />}>
        <AlertTitle>Connect Railway to see hosting costs</AlertTitle>
        <Typography component="ol" sx={{ m: 0, pl: 2.5 }}>
          {railway.steps.map((step) => (
            <li key={step.title}>
              <strong>{step.title}.</strong> {step.detail}
            </li>
          ))}
        </Typography>
      </Alert>
    );
  }
  return (
    <Stack spacing={1.5} alignItems="flex-start">
      <Alert severity="warning" sx={{ alignSelf: "stretch" }}>
        <AlertTitle>Hosting costs are not available right now</AlertTitle>
        {railway.reason}
      </Alert>
      <Button size="small" variant="outlined" onClick={onRetry}>
        Try again
      </Button>
    </Stack>
  );
}

export function BillingPage(): ReactElement {
  const api = useApi();
  const loadAi = useCallback(
    (_refresh: boolean, signal: AbortSignal) => api.getBillingAi(signal),
    [api],
  );
  const loadRailway = useCallback(
    (refresh: boolean, signal: AbortSignal) => api.getBillingRailway(refresh, signal),
    [api],
  );
  const ai = useBillingSection<BillingAiResponse>(loadAi);
  const railway = useBillingSection<BillingRailwayResponse>(
    loadRailway,
    (response) => response.refreshing,
  );

  const aiPending = ai.fetching && ai.data === undefined;
  // "loading" is the very first read, before anything has ever been saved to show.
  const railwayPending =
    (railway.fetching && railway.data === undefined) || railway.data?.railway.state === "loading";
  const busy = ai.fetching || railway.fetching;

  const aiView = ai.data?.ai;
  const railwayView = railway.data?.railway;
  const window: BillingWindow | undefined = ai.data?.window ?? railway.data?.window;
  const today = window?.to;

  const hostingPoints = hostingPointsOf(railwayView);
  const aiPoints = aiPointsOf(aiView);
  const hostingMonth = today === undefined ? null : monthToDate(hostingPoints, today);
  const aiMonth = today === undefined ? null : monthToDate(aiPoints, today);

  // The compiler memoises these; the simulation only reruns when the figures change.
  const daily =
    hostingPoints === null || aiPoints === null ? null : mergeDaily(hostingPoints, aiPoints);
  const projection =
    daily === null || today === undefined || ai.data === undefined
      ? null
      : projectMonth({
          daily,
          today,
          fractionOfTodayElapsed: fractionOfDay(ai.data.generatedAt),
        });

  const refreshAll = (): void => {
    ai.refresh();
    railway.refresh();
  };

  const forecast = projection?.forecast ?? null;
  const monthEnd = projection?.days.at(-1);
  const unpricedCalls = aiView?.state === "ready" ? aiView.unpricedCalls : 0;
  const reconciliation = railwayView?.state === "ready" ? railwayView.reconciliation : null;

  const chartsPending = aiPending || railwayPending;

  return (
    <Box>
      <PageHeader
        eyebrow="Admin"
        title="Costs"
        description="What hosting and AI have cost this month, and where the month is likely to end up."
        actions={
          <Button
            variant="outlined"
            startIcon={busy ? <CircularProgress size={16} aria-hidden /> : <AutorenewRounded />}
            onClick={refreshAll}
            disabled={busy}
          >
            {busy ? "Refreshing…" : "Refresh"}
          </Button>
        }
      />

      <Alert severity="info" icon={<InfoOutlined />} sx={{ mb: 3 }}>
        These are estimates worked out from usage and published prices, not invoices. Railway and
        your AI provider's own billing pages are the final word. Opening this page never makes an AI
        request.
      </Alert>

      <StatTileGrid>
        <StatTile
          label="This month so far"
          loading={chartsPending}
          value={money(hostingMonth === null || aiMonth === null ? null : hostingMonth + aiMonth)}
          caption="Hosting plus AI"
          tone="primary"
          featured
        />
        <StatTile
          label="Hosting, this month"
          loading={railwayPending}
          value={money(hostingMonth)}
          caption={
            railwayView?.state === "not-configured"
              ? "Railway is not connected"
              : railwayPending
                ? "Asking Railway"
                : railwayView?.state === "unavailable"
                  ? "Railway could not be read"
                  : "Railway"
          }
        />
        <StatTile
          label="AI, this month"
          loading={aiPending}
          value={money(aiMonth)}
          caption={aiView?.state === "unavailable" ? "Could not be read" : "Pay per use"}
        />
        <StatTile
          featured
          label={`Expected by ${monthEnd === undefined ? "month end" : formatDay(monthEnd)}`}
          loading={chartsPending}
          value={forecast === null ? "Not known" : `about ${formatUsd(forecast.expectedEndUsd)}`}
          caption={
            forecast !== null
              ? `Likely ${formatUsd(forecast.lowEndUsd)} to ${formatUsd(forecast.highEndUsd)}`
              : projection === null
                ? "Needs hosting and AI figures"
                : `Needs ${String(MIN_HISTORY_DAYS)} finished days of history`
          }
        />
      </StatTileGrid>

      <Stack spacing={2.5} sx={{ mt: 3 }}>
        {chartsPending && <ChartsWaiting />}

        {railway.error !== undefined && railway.data === undefined && (
          <ErrorState error={railway.error} onRetry={railway.retry} />
        )}
        {ai.error !== undefined && ai.data === undefined && (
          <ErrorState error={ai.error} onRetry={ai.retry} />
        )}
        {railway.error !== undefined && railway.data !== undefined && (
          <Alert severity="warning">
            Could not update hosting costs just now, so these are the figures from{" "}
            {timeOfDay(railway.data.generatedAt)}. {railway.error.message}
          </Alert>
        )}
        {railway.data?.refreshFailure !== undefined && railway.data.refreshFailure !== null && (
          <Alert severity="warning">
            Railway could not be read just now, so these are the figures from{" "}
            {timeOfDay(railway.data.generatedAt)}. {railway.data.refreshFailure}
          </Alert>
        )}
        {railway.data?.refreshDeclined === true && !railway.fetching && (
          <Alert severity="info" icon={<InfoOutlined />}>
            Hosting figures were read from Railway less than a minute ago, so they are already up to
            date.
          </Alert>
        )}
        {railwayView !== undefined &&
          railwayView.state !== "ready" &&
          railwayView.state !== "loading" && (
            <RailwayProblem railway={railwayView} onRetry={railway.retry} />
          )}
        {aiView?.state === "unavailable" && (
          <Alert severity="warning">
            <AlertTitle>AI costs are not available right now</AlertTitle>
            {aiView.reason}
          </Alert>
        )}

        {projection !== null && daily !== null && (
          <>
            <Panel
              title="This month, and where it is heading"
              busy={railway.fetching}
              status={
                railway.data !== undefined && (
                  <Freshness
                    at={railway.data.generatedAt}
                    updating={railway.fetching || railway.data.refreshing}
                  />
                )
              }
              caption={
                forecast === null ? (
                  <>
                    Not enough history to forecast the rest of the month yet: there{" "}
                    {projection.historyDays === 1 ? "is" : "are"}{" "}
                    {formatCount(projection.historyDays)} finished{" "}
                    {projection.historyDays === 1 ? "day" : "days"} to go on and at least{" "}
                    {formatCount(MIN_HISTORY_DAYS)} are needed.
                  </>
                ) : (
                  <>
                    Expected to finish {formatDay(monthEnd ?? "")} at about{" "}
                    <strong>{formatUsd(forecast.expectedEndUsd)}</strong>, most likely between{" "}
                    {formatUsd(forecast.lowEndUsd)} and {formatUsd(forecast.highEndUsd)}.
                  </>
                )
              }
            >
              <WithDetails label="monthly costs" table={<MonthTable projection={projection} />}>
                <MonthStackChart projection={projection} />
                <Box sx={{ mt: 1 }}>
                  <Legend
                    items={[
                      { label: "Hosting", colour: SERIES.hosting },
                      { label: "AI", colour: SERIES.ai },
                      { label: "Total (top of the stack)", colour: SERIES.total, line: true },
                      ...(forecast === null
                        ? []
                        : [
                            { label: "Likely range for month end", colour: SERIES.band },
                            {
                              label: "Forecast",
                              colour: SERIES.total,
                              line: true,
                              faint: true,
                            },
                          ]),
                    ]}
                  />
                </Box>
              </WithDetails>
              <HowItWorks historyDays={projection.historyDays} />
            </Panel>

            <Panel
              title="Day by day"
              caption="What hosting and AI cost together on each of the last 31 days."
              busy={ai.fetching}
            >
              <WithDetails label="daily costs" table={<DailyTable days={daily} />}>
                <DailyColumns days={daily} />
                <Box sx={{ mt: 1 }}>
                  <Legend
                    items={[
                      { label: "Hosting + AI", colour: SERIES.bars },
                      { label: "Today, still counting", colour: SERIES.bars, faint: true },
                    ]}
                  />
                </Box>
              </WithDetails>
            </Panel>
          </>
        )}

        {unpricedCalls > 0 && (
          <Alert severity="warning">
            {formatCount(unpricedCalls)} AI requests used a model with no known price, so the AI
            figures are lower than the true cost.
          </Alert>
        )}
        {reconciliation !== null && !reconciliation.agrees && (
          <Alert severity="warning" icon={<WarningAmberRounded />}>
            Railway reports {formatUsd(reconciliation.reportedUsd)} for its billing period; the
            usage here works out to {formatUsd(reconciliation.calculatedUsd)}. Treat the hosting
            figures as a guide rather than exact dollars.
          </Alert>
        )}
        {reconciliation?.agrees === true && (
          <Typography variant="caption" color="text.secondary">
            <CheckCircleOutlineRounded fontSize="inherit" sx={{ verticalAlign: "-2px", mr: 0.5 }} />
            Hosting figures agree with Railway's own total.
          </Typography>
        )}
      </Stack>

      {window !== undefined && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 3 }}>
          Figures for {formatDay(window.from)} to {formatDay(window.to)} (UTC days).
        </Typography>
      )}
    </Box>
  );
}

import AutorenewRounded from "@mui/icons-material/AutorenewRounded";
import CheckCircleOutlineRounded from "@mui/icons-material/CheckCircleOutlineRounded";
import InfoOutlined from "@mui/icons-material/InfoOutlined";
import SavingsOutlined from "@mui/icons-material/SavingsOutlined";
import WarningAmberRounded from "@mui/icons-material/WarningAmberRounded";
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Chip,
  CircularProgress,
  Collapse,
  LinearProgress,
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
import {
  compareAdvice,
  type AiBillingReady,
  type AiBillingView,
  type BillingAdvice,
  type BillingAiResponse,
  type BillingRailwayResponse,
  type BillingWindow,
  type CostForecast,
  type DailyCostPoint,
  type RailwayBillingReady,
  type RailwayBillingView,
  type RailwayResource,
} from "@stockcontrol/contracts";
import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from "react";

import { useApi } from "../api/ApiContext";
import { ErrorState, PageHeader, StatTile } from "../components/DataStates";
import {
  DailyColumns,
  ForecastChart,
  Legend,
  RankedBar,
  SegmentedBar,
  SERIES,
} from "../features/billing/BillingCharts";
import { useBillingSection } from "../features/billing/useBillingSection";
import {
  featureLabel,
  formatCount,
  formatDay,
  formatPercent,
  formatUsd,
} from "../features/billing/format";

const RESOURCE_LABELS: Readonly<Record<RailwayResource, string>> = {
  cpu: "CPU",
  memory: "Memory",
  network: "Network traffic",
  volume: "Volume storage",
};

const RESOURCE_COLOURS: Readonly<Record<RailwayResource, string>> = {
  cpu: SERIES.blue,
  memory: SERIES.orange,
  network: SERIES.aqua,
  volume: SERIES.yellow,
};

const RESOURCE_ORDER: readonly RailwayResource[] = ["cpu", "memory", "network", "volume"];

function Section({
  title,
  description,
  status,
  busy = false,
  children,
}: {
  readonly title: string;
  readonly description?: string;
  /** When these figures are from, and whether newer ones are on the way. */
  readonly status?: ReactNode;
  readonly busy?: boolean;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Box component="section" aria-label={title} aria-busy={busy} sx={{ mt: 4 }}>
      <Stack direction="row" spacing={1.5} alignItems="center" useFlexGap flexWrap="wrap">
        <Typography component="h2" variant="h3">
          {title}
        </Typography>
        {status}
      </Stack>
      {description !== undefined && (
        <Typography color="text.secondary" sx={{ mt: 0.5, mb: 2, maxWidth: 720 }}>
          {description}
        </Typography>
      )}
      <Stack spacing={2.5} sx={{ mt: description === undefined ? 2 : 0 }}>
        {children}
      </Stack>
    </Box>
  );
}

function Panel({
  title,
  caption,
  children,
}: {
  readonly title: string;
  readonly caption?: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
      <Typography component="h3" variant="h4">
        {title}
      </Typography>
      {caption !== undefined && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {caption}
        </Typography>
      )}
      {children}
    </Paper>
  );
}

/** Every chart has a table of the same figures, for screen readers and for exact values. */
function WithTable({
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

function DailyTable({
  points,
  caption,
}: {
  readonly points: readonly DailyCostPoint[];
  readonly caption: string;
}): ReactElement {
  return (
    <TableContainer sx={{ maxHeight: 320 }}>
      <Table size="small" stickyHeader>
        <caption style={{ position: "absolute", left: -9999 }}>{caption}</caption>
        <TableHead>
          <TableRow>
            <TableCell>Day</TableCell>
            <TableCell align="right">Cost</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {[...points].reverse().map((point) => (
            <TableRow key={point.date}>
              <TableCell>
                {formatDay(point.date)}
                {point.partial ? " (today, so far)" : ""}
              </TableCell>
              <TableCell align="right">{formatUsd(point.costUsd)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

const confidenceText: Readonly<Record<CostForecast["confidence"], string>> = {
  low: "Low confidence: there is very little history yet.",
  medium: "Medium confidence: usage varies from day to day.",
  high: "Fairly steady recent usage.",
};

function ForecastSummary({ forecast }: { readonly forecast: CostForecast }): ReactElement {
  return (
    <Stack spacing={0.5} sx={{ mb: 1 }}>
      <Typography>
        Expected to finish {formatDay(forecast.periodEnd)} at about{" "}
        <strong>{formatUsd(forecast.expectedUsd)}</strong>, most likely between{" "}
        {formatUsd(forecast.lowUsd)} and {formatUsd(forecast.highUsd)}.
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {forecast.basis} {confidenceText[forecast.confidence]}
      </Typography>
    </Stack>
  );
}

const severityMeta = {
  saving: { label: "Saves money", colour: "success", icon: <SavingsOutlined fontSize="small" /> },
  watch: {
    label: "Worth checking",
    colour: "warning",
    icon: <WarningAmberRounded fontSize="small" />,
  },
  info: { label: "Good to know", colour: "default", icon: <InfoOutlined fontSize="small" /> },
} as const;

function AdviceList({ advice }: { readonly advice: readonly BillingAdvice[] }): ReactElement {
  if (advice.length === 0) {
    return (
      <Alert severity="success" icon={<CheckCircleOutlineRounded />}>
        Nothing stands out. Spend looks steady and there is no obvious saving to make right now.
      </Alert>
    );
  }
  return (
    <Stack spacing={1.5} component="ul" sx={{ m: 0, p: 0, listStyle: "none" }}>
      {advice.map((item) => {
        const meta = severityMeta[item.severity];
        return (
          <Paper key={item.id} component="li" variant="outlined" sx={{ p: 2 }}>
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
              <Chip
                size="small"
                icon={meta.icon}
                label={meta.label}
                color={meta.colour}
                variant="outlined"
              />
              <Chip
                size="small"
                variant="outlined"
                label={item.area === "railway" ? "Hosting" : "AI"}
              />
              {item.estimatedMonthlySavingUsd !== null && (
                <Chip
                  size="small"
                  color="success"
                  label={`Up to ${formatUsd(item.estimatedMonthlySavingUsd)} a month`}
                />
              )}
            </Stack>
            <Typography component="h4" variant="h4" sx={{ mt: 1 }}>
              {item.title}
            </Typography>
            <Typography color="text.secondary" sx={{ mt: 0.5 }}>
              {item.detail}
            </Typography>
          </Paper>
        );
      })}
    </Stack>
  );
}

function RailwaySection({ railway }: { readonly railway: RailwayBillingView }): ReactElement {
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
  if (railway.state === "unavailable") {
    return (
      <Alert severity="warning">
        <AlertTitle>Hosting costs are not available right now</AlertTitle>
        {railway.reason}
      </Alert>
    );
  }
  return <RailwayReady railway={railway} />;
}

function RailwayReady({ railway }: { readonly railway: RailwayBillingReady }): ReactElement {
  const highest = Math.max(0, ...railway.byService.map((service) => service.costUsd));
  const legend = RESOURCE_ORDER.map((resource) => ({
    label: RESOURCE_LABELS[resource],
    colour: RESOURCE_COLOURS[resource],
  }));

  return (
    <>
      <Panel title="Where the month is heading" caption={`Project: ${railway.projectName}`}>
        <ForecastSummary forecast={railway.forecast} />
        <ForecastChart
          daily={railway.daily}
          forecast={railway.forecast}
          colour={SERIES.blue}
          name="Hosting spend this billing period"
        />
        <Legend
          items={[
            { label: "Spent so far", colour: SERIES.blue },
            { label: "Expected (dashed) and likely range (shaded)", colour: "#9DC8F7" },
          ]}
        />
        {railway.railwayEstimateUsd !== null && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Railway's own end-of-period estimate is {formatUsd(railway.railwayEstimateUsd)}.
          </Typography>
        )}
        {railway.reconciliation !== null && (
          <Alert
            severity={railway.reconciliation.agrees ? "success" : "warning"}
            sx={{ mt: 1.5 }}
            icon={
              railway.reconciliation.agrees ? (
                <CheckCircleOutlineRounded />
              ) : (
                <WarningAmberRounded />
              )
            }
          >
            Railway reports {formatUsd(railway.reconciliation.reportedUsd)} for this period; the
            usage here works out to {formatUsd(railway.reconciliation.calculatedUsd)}.{" "}
            {railway.reconciliation.agrees
              ? "They agree, so the split below can be trusted."
              : "They differ, so treat the split below as proportions rather than exact dollars."}
          </Alert>
        )}
        {railway.usageLimits !== null &&
          (railway.usageLimits.softLimitUsd !== null ||
            railway.usageLimits.hardLimitUsd !== null) && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              Spending limits on Railway:{" "}
              {railway.usageLimits.softLimitUsd === null
                ? ""
                : `alert at ${formatUsd(railway.usageLimits.softLimitUsd)}`}
              {railway.usageLimits.softLimitUsd !== null &&
              railway.usageLimits.hardLimitUsd !== null
                ? ", "
                : ""}
              {railway.usageLimits.hardLimitUsd === null
                ? ""
                : `services stop at ${formatUsd(railway.usageLimits.hardLimitUsd)}`}
              .
            </Typography>
          )}
      </Panel>

      <Panel title="Day by day" caption="What hosting cost on each of the last 31 days.">
        <WithTable
          label="hosting costs"
          table={<DailyTable points={railway.daily} caption="Hosting cost per day" />}
        >
          <DailyColumns points={railway.daily} colour={SERIES.blue} name="Hosting" />
        </WithTable>
      </Panel>

      <Panel title="What it is spent on" caption="The same total, split by the kind of resource.">
        <Legend items={legend} />
        <Box sx={{ my: 1.5 }}>
          <SegmentedBar
            name="Hosting by resource"
            scale={railway.totalUsd}
            segments={RESOURCE_ORDER.map((resource) => ({
              label: RESOURCE_LABELS[resource],
              value: railway.byResource.find((entry) => entry.resource === resource)?.costUsd ?? 0,
              colour: RESOURCE_COLOURS[resource],
            }))}
          />
        </Box>
        <TableContainer>
          <Table size="small">
            <caption style={{ position: "absolute", left: -9999 }}>
              Hosting cost by resource
            </caption>
            <TableHead>
              <TableRow>
                <TableCell>Resource</TableCell>
                <TableCell align="right">Used</TableCell>
                <TableCell align="right">Cost</TableCell>
                <TableCell align="right">Share</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {RESOURCE_ORDER.map((resource) => {
                const entry = railway.byResource.find(
                  (candidate) => candidate.resource === resource,
                );
                return (
                  <TableRow key={resource}>
                    <TableCell>{RESOURCE_LABELS[resource]}</TableCell>
                    <TableCell align="right">
                      {entry === undefined ? "–" : `${formatCount(entry.quantity)} ${entry.unit}`}
                    </TableCell>
                    <TableCell align="right">{formatUsd(entry?.costUsd ?? 0)}</TableCell>
                    <TableCell align="right">
                      {formatPercent(
                        railway.totalUsd === 0 ? 0 : (entry?.costUsd ?? 0) / railway.totalUsd,
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Panel>

      <Panel title="Service by service" caption="Which part of StockControl the cost belongs to.">
        <Legend items={legend} />
        <TableContainer sx={{ mt: 1 }}>
          <Table size="small">
            <caption style={{ position: "absolute", left: -9999 }}>Hosting cost by service</caption>
            <TableHead>
              <TableRow>
                <TableCell>Service</TableCell>
                <TableCell sx={{ minWidth: 140 }}>Split</TableCell>
                <TableCell align="right">Average memory</TableCell>
                <TableCell align="right">Cost</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {railway.byService.map((service) => (
                <TableRow key={service.serviceId}>
                  <TableCell>{service.name}</TableCell>
                  <TableCell>
                    <SegmentedBar
                      name={service.name}
                      scale={highest}
                      segments={RESOURCE_ORDER.map((resource) => ({
                        label: RESOURCE_LABELS[resource],
                        value:
                          service.byResource.find((entry) => entry.resource === resource)
                            ?.costUsd ?? 0,
                        colour: RESOURCE_COLOURS[resource],
                      }))}
                    />
                  </TableCell>
                  <TableCell align="right">{service.averageMemoryGb.toFixed(2)} GB</TableCell>
                  <TableCell align="right">{formatUsd(service.costUsd)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Panel>
    </>
  );
}

function BudgetMeter({
  ai,
}: {
  readonly ai: { readonly budget: AiBillingReady["budget"] };
}): ReactElement | null {
  if (ai.budget === null) {
    return null;
  }
  const used = Math.min(100, ai.budget.fractionUsed * 100);
  return (
    <Box sx={{ mb: 2 }}>
      <Typography variant="body2">
        {formatUsd(ai.budget.monthToDateUsd)} of this month's{" "}
        {formatUsd(ai.budget.monthlyBudgetUsd)} AI budget used (
        {formatPercent(ai.budget.fractionUsed)})
      </Typography>
      <LinearProgress
        variant="determinate"
        value={used}
        color={
          ai.budget.fractionUsed >= 1
            ? "error"
            : ai.budget.fractionUsed >= 0.8
              ? "warning"
              : "primary"
        }
        aria-label="AI budget used this month"
        sx={{ mt: 0.5, height: 8, borderRadius: 4 }}
      />
    </Box>
  );
}

function AiSection({ ai }: { readonly ai: AiBillingView }): ReactElement {
  if (ai.state === "unavailable") {
    return (
      <Alert severity="warning">
        <AlertTitle>AI costs are not available right now</AlertTitle>
        {ai.reason}
      </Alert>
    );
  }
  if (ai.state === "idle") {
    return (
      <Panel title="No AI use in the last month">
        <BudgetMeter ai={ai} />
        <Typography color="text.secondary">
          Nobody has used an AI feature, so nothing has been spent. AI is only ever used when
          someone presses its button; opening this page never calls it.
        </Typography>
      </Panel>
    );
  }
  const topFeature = Math.max(0, ...ai.byFeature.map((feature) => feature.costUsd));
  const topModel = Math.max(0, ...ai.byModel.map((model) => model.costUsd));

  return (
    <>
      <Panel title="Where the month is heading" caption="AI is billed by the calendar month.">
        <BudgetMeter ai={ai} />
        <ForecastSummary forecast={ai.forecast} />
        <ForecastChart
          daily={ai.daily}
          forecast={ai.forecast}
          colour={SERIES.orange}
          name="AI spend this month"
          budgetUsd={ai.budget?.monthlyBudgetUsd}
        />
        <Legend
          items={[
            { label: "Spent so far", colour: SERIES.orange },
            { label: "Expected (dashed) and likely range (shaded)", colour: "#FAC7A8" },
          ]}
        />
      </Panel>

      <Panel title="Day by day" caption="What AI requests cost on each of the last 31 days.">
        <WithTable
          label="AI costs"
          table={<DailyTable points={ai.daily} caption="AI cost per day" />}
        >
          <DailyColumns points={ai.daily} colour={SERIES.orange} name="AI" />
        </WithTable>
      </Panel>

      <Panel
        title="Which features cost the most"
        caption={`${formatCount(ai.calls)} requests, ${formatCount(ai.inputTokens)} tokens in, ${formatCount(ai.outputTokens)} out${
          ai.cachedInputTokens > 0
            ? `, ${formatCount(ai.cachedInputTokens)} read from the provider's cache`
            : ""
        }.`}
      >
        <TableContainer>
          <Table size="small">
            <caption style={{ position: "absolute", left: -9999 }}>AI cost by feature</caption>
            <TableHead>
              <TableRow>
                <TableCell>Feature</TableCell>
                <TableCell sx={{ minWidth: 120 }}>Share</TableCell>
                <TableCell align="right">Requests</TableCell>
                <TableCell align="right">Failed</TableCell>
                <TableCell align="right">Cost</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {ai.byFeature.map((feature) => (
                <TableRow key={feature.feature}>
                  <TableCell>{featureLabel(feature.feature)}</TableCell>
                  <TableCell>
                    <RankedBar
                      value={feature.costUsd}
                      maximum={topFeature}
                      colour={SERIES.orange}
                      name={featureLabel(feature.feature)}
                    />
                  </TableCell>
                  <TableCell align="right">{formatCount(feature.calls)}</TableCell>
                  <TableCell align="right">{formatCount(feature.failedCalls)}</TableCell>
                  <TableCell align="right">{formatUsd(feature.costUsd)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Panel>

      <Panel title="Which models were used">
        <TableContainer>
          <Table size="small">
            <caption style={{ position: "absolute", left: -9999 }}>AI cost by model</caption>
            <TableHead>
              <TableRow>
                <TableCell>Model</TableCell>
                <TableCell sx={{ minWidth: 120 }}>Share</TableCell>
                <TableCell align="right">Requests</TableCell>
                <TableCell align="right">Cost</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {ai.byModel.map((model) => (
                <TableRow key={model.model}>
                  <TableCell>{model.model}</TableCell>
                  <TableCell>
                    <RankedBar
                      value={model.costUsd}
                      maximum={topModel}
                      colour={SERIES.orange}
                      name={model.model}
                    />
                  </TableCell>
                  <TableCell align="right">{formatCount(model.calls)}</TableCell>
                  <TableCell align="right">{formatUsd(model.costUsd)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        {ai.unpricedCalls > 0 && (
          <Alert severity="warning" sx={{ mt: 1.5 }}>
            {formatCount(ai.unpricedCalls)} requests used a model with no known price, so the
            figures above are lower than the true cost.
          </Alert>
        )}
      </Panel>
    </>
  );
}

function PanelSkeleton({ chart = true }: { readonly chart?: boolean }): ReactElement {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
      <Skeleton variant="text" width={220} height={32} />
      <Skeleton variant="text" width="70%" />
      {chart && <Skeleton variant="rounded" height={200} sx={{ mt: 1.5 }} />}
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
function RailwayWaiting(): ReactElement {
  const seconds = useElapsedSeconds();
  const message =
    seconds < 5
      ? "Asking Railway for this month's usage…"
      : seconds < 30
        ? "Still waiting on Railway. This can take up to 30 seconds."
        : "Railway is taking longer than usual. The AI costs on this page are already up to date.";
  return (
    <Stack spacing={2.5} role="status" aria-live="polite" aria-label="Loading hosting costs">
      <Stack direction="row" spacing={1.5} alignItems="center">
        <CircularProgress size={18} aria-hidden />
        <Typography color="text.secondary">{message}</Typography>
      </Stack>
      <PanelSkeleton />
      <PanelSkeleton chart={false} />
    </Stack>
  );
}

function AiWaiting(): ReactElement {
  return (
    <Stack spacing={2.5} role="status" aria-live="polite" aria-label="Loading AI costs">
      <PanelSkeleton />
      <PanelSkeleton chart={false} />
    </Stack>
  );
}

function AdviceWaiting(): ReactElement {
  return (
    <Stack spacing={1.5} role="status" aria-live="polite" aria-label="Working out where to save">
      <Skeleton variant="rounded" height={88} />
      <Skeleton variant="rounded" height={88} />
    </Stack>
  );
}

const timeOfDay = (iso: string): string =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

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

/** What each half knows about its own total, or null when it cannot say. */
const aiTotalOf = (ai: AiBillingView | undefined): number | null =>
  ai === undefined || ai.state === "unavailable" ? null : ai.state === "idle" ? 0 : ai.totalUsd;
const aiForecastOf = (ai: AiBillingView | undefined): number | null =>
  ai === undefined || ai.state === "unavailable"
    ? null
    : ai.state === "idle"
      ? 0
      : ai.forecast.expectedUsd;
const railwayTotalOf = (railway: RailwayBillingView | undefined): number | null =>
  railway?.state === "ready" ? railway.totalUsd : null;
const railwayForecastOf = (railway: RailwayBillingView | undefined): number | null =>
  railway?.state === "ready" ? railway.forecast.expectedUsd : null;

const sumKnown = (...parts: readonly (number | null)[]): number | null =>
  parts.some((part) => part === null)
    ? null
    : parts.reduce<number>((sum, part) => sum + (part ?? 0), 0);

const money = (value: number | null): string => (value === null ? "Not known" : formatUsd(value));

function AdviceSection({
  advice,
  waiting,
  missing,
}: {
  readonly advice: readonly BillingAdvice[];
  readonly waiting: boolean;
  /** Which half could not be read, so "nothing stands out" is not claimed on half the evidence. */
  readonly missing: string | null;
}): ReactElement {
  if (waiting && advice.length === 0) {
    return <AdviceWaiting />;
  }
  return (
    <>
      {advice.length === 0 && missing !== null ? (
        <Alert severity="info" icon={<InfoOutlined />}>
          Nothing to suggest from the figures that could be read. {missing}
        </Alert>
      ) : (
        <AdviceList advice={advice} />
      )}
      {waiting && (
        <Typography variant="body2" color="text.secondary" role="status">
          Still working out suggestions about hosting…
        </Typography>
      )}
      {!waiting && missing !== null && advice.length > 0 && (
        <Typography variant="body2" color="text.secondary">
          {missing}
        </Typography>
      )}
    </>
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
  const railwayPending = railway.fetching && railway.data === undefined;
  const busy = ai.fetching || railway.fetching;

  const aiView = ai.data?.ai;
  const railwayView = railway.data?.railway;
  const window: BillingWindow | undefined = ai.data?.window ?? railway.data?.window;

  const advice = [...(ai.data?.advice ?? []), ...(railway.data?.advice ?? [])].sort(compareAdvice);
  const missing =
    railwayPending || railwayView?.state === "ready"
      ? null
      : "Suggestions about hosting need Railway's figures.";

  const refreshAll = (): void => {
    ai.refresh();
    railway.refresh();
  };

  return (
    <Box>
      <PageHeader
        eyebrow="Admin"
        title="Costs"
        description="What hosting and AI cost over the last month, where it went, where it is heading, and how to spend less."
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

      <Box
        sx={{
          display: "grid",
          gap: 1.5,
          gridTemplateColumns: { xs: "1fr 1fr", md: "repeat(4, 1fr)" },
        }}
      >
        <StatTile
          label="Last 31 days, all"
          loading={aiPending || railwayPending}
          value={money(sumKnown(aiTotalOf(aiView), railwayTotalOf(railwayView)))}
          caption="Hosting plus AI"
          tone="primary"
        />
        <StatTile
          label="Hosting, last 31 days"
          loading={railwayPending}
          value={money(railwayTotalOf(railwayView))}
          caption={
            railwayView?.state === "ready"
              ? railwayView.projectName
              : railwayView?.state === "not-configured"
                ? "Railway is not connected"
                : railwayPending
                  ? "Asking Railway"
                  : "Railway could not be read"
          }
        />
        <StatTile
          label="AI, last 31 days"
          loading={aiPending}
          value={money(aiTotalOf(aiView))}
          caption={
            aiView?.state === "ready" ? `${formatCount(aiView.calls)} requests` : "Pay per use"
          }
        />
        <StatTile
          label="Forecast, this period"
          loading={aiPending || railwayPending}
          value={money(sumKnown(aiForecastOf(aiView), railwayForecastOf(railwayView)))}
          caption="Hosting plus AI, end of period"
        />
      </Box>

      <Section
        title="How to spend less"
        description="Specific to your own figures. A saving is only quoted where it can be worked out from recorded usage."
        busy={aiPending || railwayPending}
      >
        <AdviceSection advice={advice} waiting={aiPending || railwayPending} missing={missing} />
      </Section>

      <Section
        title="Hosting on Railway"
        description="Memory, processor, network traffic and storage for every service, converted to dollars at Railway's published prices."
        busy={railway.fetching}
        status={
          railway.data !== undefined &&
          railway.data.railway.state === "ready" && (
            <Freshness
              at={railway.data.generatedAt}
              updating={railway.fetching || railway.data.refreshing}
            />
          )
        }
      >
        {railwayPending && <RailwayWaiting />}
        {railway.error !== undefined && railway.data === undefined && (
          <ErrorState error={railway.error} onRetry={railway.retry} />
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
        {railway.data !== undefined && <RailwaySection railway={railway.data.railway} />}
        {railway.data?.railway.state === "unavailable" && (
          <Box>
            <Button size="small" variant="outlined" onClick={railway.retry}>
              Try again
            </Button>
          </Box>
        )}
      </Section>

      <Section
        title="AI requests"
        description="Every AI request is recorded when someone presses an AI button, so this is a count of real spend, priced from a built-in rate card."
        busy={ai.fetching}
        status={
          ai.data !== undefined && <Freshness at={ai.data.generatedAt} updating={ai.fetching} />
        }
      >
        {aiPending && <AiWaiting />}
        {ai.error !== undefined && ai.data === undefined && (
          <ErrorState error={ai.error} onRetry={ai.retry} />
        )}
        {ai.data !== undefined && <AiSection ai={ai.data.ai} />}
      </Section>

      {window !== undefined && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 3 }}>
          Figures for {formatDay(window.from)} to {formatDay(window.to)} (UTC days).
        </Typography>
      )}
    </Box>
  );
}

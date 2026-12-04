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
  Collapse,
  LinearProgress,
  Paper,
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
  AiBillingReady,
  BillingAdvice,
  BillingOverviewResponse,
  CostForecast,
  DailyCostPoint,
  RailwayBillingReady,
  RailwayResource,
} from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement, type ReactNode } from "react";

import { useApi, useResource } from "../api/ApiContext";
import { ErrorState, LoadingRows, PageHeader, StatTile } from "../components/DataStates";
import {
  DailyColumns,
  ForecastChart,
  Legend,
  RankedBar,
  SegmentedBar,
  SERIES,
} from "../features/billing/BillingCharts";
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
  children,
}: {
  readonly title: string;
  readonly description?: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Box component="section" aria-label={title} sx={{ mt: 4 }}>
      <Typography component="h2" variant="h3">
        {title}
      </Typography>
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

function RailwaySection({
  railway,
}: {
  readonly railway: BillingOverviewResponse["railway"];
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

function AiSection({ ai }: { readonly ai: BillingOverviewResponse["ai"] }): ReactElement {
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

export function BillingPage(): ReactElement {
  const api = useApi();
  const [refreshes, setRefreshes] = useState(0);
  const load = useCallback(
    (signal: AbortSignal) => api.getBillingOverview(refreshes > 0, signal),
    [api, refreshes],
  );
  const overview = useResource(load);
  const data = overview.data;

  return (
    <Box>
      <PageHeader
        eyebrow="Admin"
        title="Costs"
        description="What hosting and AI cost over the last month, where it went, where it is heading, and how to spend less."
        actions={
          <Button
            variant="outlined"
            startIcon={<AutorenewRounded />}
            onClick={() => setRefreshes((count) => count + 1)}
            disabled={overview.status === "loading"}
          >
            Refresh
          </Button>
        }
      />

      {overview.status === "loading" && data === undefined && <LoadingRows label="Loading costs" />}
      {overview.status === "error" && overview.error !== undefined && (
        <ErrorState error={overview.error} onRetry={overview.reload} />
      )}

      {data !== undefined && (
        <>
          <Alert severity="info" icon={<InfoOutlined />} sx={{ mb: 3 }}>
            These are estimates worked out from usage and published prices, not invoices. Railway
            and your AI provider's own billing pages are the final word. Opening this page never
            makes an AI request.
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
              value={
                data.combinedLastWindowUsd === null
                  ? "Not known"
                  : formatUsd(data.combinedLastWindowUsd)
              }
              caption="Hosting plus AI"
              tone="primary"
            />
            <StatTile
              label="Hosting, last 31 days"
              value={
                data.railway.state === "ready" ? formatUsd(data.railway.totalUsd) : "Not known"
              }
              caption={
                data.railway.state === "ready"
                  ? data.railway.projectName
                  : "Railway is not connected"
              }
            />
            <StatTile
              label="AI, last 31 days"
              value={
                data.ai.state === "ready"
                  ? formatUsd(data.ai.totalUsd)
                  : data.ai.state === "idle"
                    ? "$0.00"
                    : "Not known"
              }
              caption={
                data.ai.state === "ready" ? `${formatCount(data.ai.calls)} requests` : "Pay per use"
              }
            />
            <StatTile
              label="Forecast, this period"
              value={
                data.combinedForecastUsd === null
                  ? "Not known"
                  : formatUsd(data.combinedForecastUsd)
              }
              caption="Hosting plus AI, end of period"
            />
          </Box>

          <Section
            title="How to spend less"
            description="Specific to your own figures. A saving is only quoted where it can be worked out from recorded usage."
          >
            <AdviceList advice={data.advice} />
          </Section>

          <Section
            title="Hosting on Railway"
            description="Memory, processor, network traffic and storage for every service, converted to dollars at Railway's published prices."
          >
            <RailwaySection railway={data.railway} />
          </Section>

          <Section
            title="AI requests"
            description="Every AI request is recorded when someone presses an AI button, so this is a count of real spend, priced from a built-in rate card."
          >
            <AiSection ai={data.ai} />
          </Section>

          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 3 }}>
            Figures for {formatDay(data.window.from)} to {formatDay(data.window.to)} (UTC days).
            Updated{" "}
            {new Date(data.generatedAt).toLocaleTimeString(undefined, {
              hour: "2-digit",
              minute: "2-digit",
            })}
            .
          </Typography>
        </>
      )}
    </Box>
  );
}

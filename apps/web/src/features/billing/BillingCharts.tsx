import { Box, Stack, Typography } from "@mui/material";
import type { CostForecast, DailyCostPoint } from "@stockcontrol/contracts";
import { useState, type ReactElement } from "react";

import { formatDay, formatUsd } from "./format";

/*
 * Plain SVG and HTML rather than a charting library: the product promises the
 * browser reaches no third party, which rules out anything loaded from a CDN,
 * and a library would add a large dependency for three simple shapes.
 *
 * Colours are the validated categorical slots 1 to 4 in fixed order. Orange,
 * aqua and yellow sit under 3:1 on white, so every chart here has a visible
 * legend and a table beside it, and no colour carries meaning alone.
 */
export const SERIES = {
  blue: "#257de0",
  orange: "#f47230",
  aqua: "#00b894",
  yellow: "#f2a600",
} as const;

const GRID = "#E4E8EE";
const AXIS_TEXT = "#5B6475";

/** A tick step that lands on round numbers for any maximum. */
export function niceMaximum(value: number): number {
  if (value <= 0) {
    return 1;
  }
  const exponent = Math.floor(Math.log10(value));
  const base = 10 ** exponent;
  const fraction = value / base;
  const step = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return step * base;
}

interface LegendItem {
  readonly label: string;
  readonly colour: string;
}

export function Legend({ items }: { readonly items: readonly LegendItem[] }): ReactElement {
  return (
    <Stack
      direction="row"
      spacing={2}
      useFlexGap
      flexWrap="wrap"
      component="ul"
      sx={{ m: 0, p: 0, listStyle: "none" }}
    >
      {items.map((item) => (
        <Stack key={item.label} component="li" direction="row" spacing={0.75} alignItems="center">
          <Box
            aria-hidden
            sx={{ width: 10, height: 10, borderRadius: "3px", bgcolor: item.colour }}
          />
          <Typography variant="caption" color="text.secondary">
            {item.label}
          </Typography>
        </Stack>
      ))}
    </Stack>
  );
}

interface DailyColumnsProps {
  readonly points: readonly DailyCostPoint[];
  readonly colour: string;
  readonly name: string;
}

const WIDTH = 720;
const HEIGHT = 220;
const MARGIN = { top: 12, right: 8, bottom: 26, left: 52 };

/** One column per day. Today is drawn lighter because it is still accumulating. */
export function DailyColumns({ points, colour, name }: DailyColumnsProps): ReactElement {
  const [hovered, setHovered] = useState<number | null>(null);
  const maximum = niceMaximum(Math.max(0, ...points.map((point) => point.costUsd)));
  const innerWidth = WIDTH - MARGIN.left - MARGIN.right;
  const innerHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const slot = innerWidth / Math.max(1, points.length);
  const barWidth = Math.min(24, slot - 2);
  const y = (value: number): number => MARGIN.top + innerHeight - (value / maximum) * innerHeight;
  const ticks = [0, maximum / 2, maximum];
  const total = points.reduce((sum, point) => sum + point.costUsd, 0);
  const peak = points.reduce<DailyCostPoint | null>(
    (best, point) => (best === null || point.costUsd > best.costUsd ? point : best),
    null,
  );

  const active = hovered === null ? null : (points[hovered] ?? null);

  return (
    <Box sx={{ position: "relative" }}>
      <svg
        viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
        role="img"
        aria-label={`${name}, daily cost over ${String(points.length)} days, ${formatUsd(total)} in total${
          peak === null ? "" : `, highest on ${formatDay(peak.date)} at ${formatUsd(peak.costUsd)}`
        }. The same figures are in the table below.`}
        style={{ width: "100%", height: "auto", display: "block" }}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={MARGIN.left}
              x2={WIDTH - MARGIN.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke={GRID}
              strokeWidth={1}
            />
            <text
              x={MARGIN.left - 8}
              y={y(tick) + 4}
              textAnchor="end"
              fontSize={11}
              fill={AXIS_TEXT}
            >
              {formatUsd(tick)}
            </text>
          </g>
        ))}
        {points.map((point, index) => {
          const x = MARGIN.left + index * slot + (slot - barWidth) / 2;
          const top = y(point.costUsd);
          const height = Math.max(point.costUsd > 0 ? 2 : 0, MARGIN.top + innerHeight - top);
          const radius = Math.min(4, barWidth / 2, height);
          return (
            <g key={point.date}>
              {/* A column with a flat baseline and a 4px rounded top. */}
              <path
                d={`M${String(x)},${String(MARGIN.top + innerHeight)} v${String(-(height - radius))} a${String(radius)},${String(radius)} 0 0 1 ${String(radius)},${String(-radius)} h${String(barWidth - 2 * radius)} a${String(radius)},${String(radius)} 0 0 1 ${String(radius)},${String(radius)} v${String(height - radius)} z`}
                fill={colour}
                opacity={point.partial ? 0.45 : hovered === null || hovered === index ? 1 : 0.55}
              />
              {/* A wider invisible target than the column, so a thin one is still easy to hit. */}
              <rect
                x={MARGIN.left + index * slot}
                y={MARGIN.top}
                width={slot}
                height={innerHeight}
                fill="transparent"
                onMouseEnter={() => setHovered(index)}
                onMouseLeave={() => setHovered(null)}
              />
              {(index === 0 || index === points.length - 1 || index % 7 === 0) && (
                <text
                  x={x + barWidth / 2}
                  y={HEIGHT - 8}
                  textAnchor="middle"
                  fontSize={11}
                  fill={AXIS_TEXT}
                >
                  {formatDay(point.date)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {active !== null && (
        <Box
          role="status"
          sx={{
            position: "absolute",
            top: 0,
            left: `${String(((MARGIN.left + (hovered ?? 0) * slot + slot / 2) / WIDTH) * 100)}%`,
            transform: "translateX(-50%)",
            px: 1.25,
            py: 0.5,
            borderRadius: 1.5,
            bgcolor: "text.primary",
            color: "background.paper",
            fontSize: 12,
            pointerEvents: "none",
            whiteSpace: "nowrap",
          }}
        >
          {formatDay(active.date)}: {formatUsd(active.costUsd)}
          {active.partial ? " so far today" : ""}
        </Box>
      )}
    </Box>
  );
}

interface ForecastChartProps {
  readonly daily: readonly DailyCostPoint[];
  readonly forecast: CostForecast;
  readonly colour: string;
  readonly name: string;
  readonly budgetUsd?: number | undefined;
}

const addDays = (day: string, count: number): string =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) + count * 86_400_000).toISOString().slice(0, 10);

/**
 * Spend piling up across the period: a solid line for what has happened, a
 * dashed one for the expectation, and a pale band for the range it might land
 * in. Cumulative, because the question it answers is "where will the total end up".
 */
export function ForecastChart({
  daily,
  forecast,
  colour,
  name,
  budgetUsd,
}: ForecastChartProps): ReactElement {
  const days: string[] = [];
  for (
    let day = forecast.periodStart;
    day < forecast.periodEnd && days.length < 62;
    day = addDays(day, 1)
  ) {
    days.push(day);
  }
  const lastActualIndex = days.reduce(
    (found, day, index) => (daily.some((point) => point.date === day) ? index : found),
    -1,
  );

  const actual: number[] = [];
  let running = 0;
  for (const [index, day] of days.entries()) {
    if (index > lastActualIndex) {
      break;
    }
    running += daily.find((point) => point.date === day)?.costUsd ?? 0;
    actual.push(running);
  }
  const last = actual.at(-1) ?? 0;
  const remainingDays = Math.max(1, days.length - 1 - lastActualIndex);

  const ceiling = niceMaximum(Math.max(forecast.highUsd, budgetUsd ?? 0, last, 0.01));
  const innerWidth = WIDTH - MARGIN.left - MARGIN.right;
  const innerHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const x = (index: number): number =>
    MARGIN.left + (index / Math.max(1, days.length - 1)) * innerWidth;
  const y = (value: number): number =>
    MARGIN.top + innerHeight - (Math.min(value, ceiling) / ceiling) * innerHeight;

  const actualPath = actual
    .map((value, index) => `${index === 0 ? "M" : "L"}${String(x(index))},${String(y(value))}`)
    .join(" ");
  const endIndex = days.length - 1;
  const pathTo = (end: number): string =>
    `M${String(x(Math.max(0, lastActualIndex)))},${String(y(last))} L${String(x(endIndex))},${String(y(end))}`;
  const band = `M${String(x(Math.max(0, lastActualIndex)))},${String(y(last))} L${String(x(endIndex))},${String(y(forecast.highUsd))} L${String(x(endIndex))},${String(y(forecast.lowUsd))} Z`;
  const ticks = [0, ceiling / 2, ceiling];

  return (
    <svg
      viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
      role="img"
      aria-label={`${name}: ${formatUsd(forecast.spentSoFarUsd)} spent so far this period, forecast to end near ${formatUsd(forecast.expectedUsd)}, most likely between ${formatUsd(forecast.lowUsd)} and ${formatUsd(forecast.highUsd)}, with ${String(remainingDays)} days to go.`}
      style={{ width: "100%", height: "auto", display: "block" }}
    >
      {ticks.map((tick) => (
        <g key={tick}>
          <line
            x1={MARGIN.left}
            x2={WIDTH - MARGIN.right}
            y1={y(tick)}
            y2={y(tick)}
            stroke={GRID}
            strokeWidth={1}
          />
          <text x={MARGIN.left - 8} y={y(tick) + 4} textAnchor="end" fontSize={11} fill={AXIS_TEXT}>
            {formatUsd(tick)}
          </text>
        </g>
      ))}
      {budgetUsd !== undefined && budgetUsd > 0 && (
        <g>
          <line
            x1={MARGIN.left}
            x2={WIDTH - MARGIN.right}
            y1={y(budgetUsd)}
            y2={y(budgetUsd)}
            stroke="#B42318"
            strokeWidth={1.5}
          />
          <text
            x={WIDTH - MARGIN.right}
            y={y(budgetUsd) - 5}
            textAnchor="end"
            fontSize={11}
            fill="#B42318"
          >
            Budget {formatUsd(budgetUsd)}
          </text>
        </g>
      )}
      <path d={band} fill={colour} opacity={0.12} />
      <path
        d={pathTo(forecast.expectedUsd)}
        stroke={colour}
        strokeWidth={2}
        strokeDasharray="5 4"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d={actualPath}
        stroke={colour}
        strokeWidth={2}
        fill="none"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {actual.length > 0 && (
        <>
          <circle
            cx={x(lastActualIndex)}
            cy={y(last)}
            r={5}
            fill={colour}
            stroke="#fff"
            strokeWidth={2}
          />
          <text
            x={x(lastActualIndex)}
            y={y(last) - 10}
            textAnchor="middle"
            fontSize={11}
            fill="#172033"
          >
            {formatUsd(forecast.spentSoFarUsd)} so far
          </text>
        </>
      )}
      <circle
        cx={x(endIndex)}
        cy={y(forecast.expectedUsd)}
        r={5}
        fill="#fff"
        stroke={colour}
        strokeWidth={2}
      />
      <text
        x={x(endIndex) - 8}
        y={y(forecast.expectedUsd) - 10}
        textAnchor="end"
        fontSize={11}
        fill="#172033"
      >
        {formatUsd(forecast.expectedUsd)} expected
      </text>
      <text x={MARGIN.left} y={HEIGHT - 8} fontSize={11} fill={AXIS_TEXT}>
        {formatDay(days[0] ?? forecast.periodStart)}
      </text>
      <text x={WIDTH - MARGIN.right} y={HEIGHT - 8} textAnchor="end" fontSize={11} fill={AXIS_TEXT}>
        {formatDay(days.at(-1) ?? forecast.periodEnd)}
      </text>
    </svg>
  );
}

interface Segment {
  readonly label: string;
  readonly value: number;
  readonly colour: string;
}

/**
 * One row's cost split into its parts. Thin, no text on it: the figures sit
 * beside it in the table, and the part names are in the legend.
 */
export function SegmentedBar({
  segments,
  scale,
  name,
}: {
  readonly segments: readonly Segment[];
  /** What a full-width bar stands for, so rows are comparable with each other. */
  readonly scale: number;
  readonly name: string;
}): ReactElement {
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  return (
    <Box
      role="img"
      aria-label={`${name}: ${
        segments
          .filter((segment) => segment.value > 0)
          .map((segment) => `${segment.label} ${formatUsd(segment.value)}`)
          .join(", ") || "no cost"
      }`}
      sx={{
        display: "flex",
        gap: "2px",
        height: 8,
        width: "100%",
        bgcolor: "action.hover",
        borderRadius: 4,
        overflow: "hidden",
      }}
    >
      {segments
        .filter((segment) => segment.value > 0)
        .map((segment) => (
          <Box
            key={segment.label}
            title={`${segment.label}: ${formatUsd(segment.value)}`}
            sx={{
              width: `${String((segment.value / Math.max(scale, total, 1e-9)) * 100)}%`,
              bgcolor: segment.colour,
              borderRadius: 4,
            }}
          />
        ))}
    </Box>
  );
}

/** A single-hue bar for ranked rows, with its value as the table beside it. */
export function RankedBar({
  value,
  maximum,
  colour,
  name,
}: {
  readonly value: number;
  readonly maximum: number;
  readonly colour: string;
  readonly name: string;
}): ReactElement {
  return (
    <Box
      role="img"
      aria-label={`${name}: ${formatUsd(value)}`}
      sx={{
        height: 8,
        width: "100%",
        bgcolor: "action.hover",
        borderRadius: 4,
        overflow: "hidden",
      }}
    >
      <Box
        sx={{
          height: "100%",
          width: `${String(maximum <= 0 ? 0 : (value / maximum) * 100)}%`,
          bgcolor: colour,
          borderRadius: 4,
        }}
      />
    </Box>
  );
}

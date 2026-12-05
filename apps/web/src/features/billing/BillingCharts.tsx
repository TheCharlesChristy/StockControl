import { Box, Stack, Typography, useMediaQuery, useTheme } from "@mui/material";
import { useState, type ReactElement } from "react";

import { formatDay, formatUsd } from "./format";
import type { DayCost, MonthProjection } from "./projection";

/*
 * Plain SVG and HTML rather than a charting library: the product promises the
 * browser reaches no third party, which rules out anything loaded from a CDN,
 * and a library would add a large dependency for two simple shapes.
 *
 * Hosting and AI are the validated categorical slots 1 and 2. Orange sits under
 * 3:1 on white, so both charts have a visible legend and a table of the same
 * figures, and no colour carries meaning alone: the total is a dark line.
 */
export const SERIES = {
  hosting: "#257de0",
  ai: "#f47230",
  total: "#172033",
  bars: "#3F4F73",
  band: "#9DA7BD",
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
  const step =
    fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return step * base;
}

interface LegendItem {
  readonly label: string;
  readonly colour: string;
  /** A line in the key rather than a square, for a series drawn as a line. */
  readonly line?: boolean;
  readonly faint?: boolean;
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
            sx={{
              width: 10,
              height: item.line === true ? 3 : 10,
              borderRadius: "3px",
              bgcolor: item.colour,
              opacity: item.faint === true ? 0.4 : 1,
            }}
          />
          <Typography variant="caption" color="text.secondary">
            {item.label}
          </Typography>
        </Stack>
      ))}
    </Stack>
  );
}

/**
 * On a phone the charts are drawn on a narrower canvas rather than scaled
 * down, so the axis labels stay the size of the text around them.
 */
function useCanvas(): {
  readonly width: number;
  readonly height: number;
  readonly compact: boolean;
} {
  const theme = useTheme();
  const compact = useMediaQuery(theme.breakpoints.down("sm"));
  return compact ? { width: 360, height: 240, compact } : { width: 720, height: 260, compact };
}

const MARGIN = { top: 14, right: 12, bottom: 26, left: 48 };

const tooltipSx = {
  position: "absolute",
  top: 0,
  px: 1.25,
  py: 0.5,
  borderRadius: 1.5,
  bgcolor: "text.primary",
  color: "background.paper",
  fontSize: 12,
  pointerEvents: "none",
  whiteSpace: "nowrap",
} as const;

function Gridlines({
  ticks,
  y,
  width,
}: {
  readonly ticks: readonly number[];
  readonly y: (value: number) => number;
  readonly width: number;
}): ReactElement {
  return (
    <>
      {ticks.map((tick) => (
        <g key={tick}>
          <line
            x1={MARGIN.left}
            x2={width - MARGIN.right}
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
    </>
  );
}

/** One column per day for hosting and AI together. Today is paler: it is still counting. */
export function DailyColumns({ days }: { readonly days: readonly DayCost[] }): ReactElement {
  const { width, height } = useCanvas();
  const [active, setActive] = useState<number | null>(null);
  const totals = days.map((day) => day.hostingUsd + day.aiUsd);
  const maximum = niceMaximum(Math.max(0, ...totals));
  const innerWidth = width - MARGIN.left - MARGIN.right;
  const innerHeight = height - MARGIN.top - MARGIN.bottom;
  const slot = innerWidth / Math.max(1, days.length);
  const barWidth = Math.max(2, Math.min(24, slot - 2));
  const y = (value: number): number => MARGIN.top + innerHeight - (value / maximum) * innerHeight;
  const total = totals.reduce((sum, value) => sum + value, 0);
  const peakIndex = totals.reduce(
    (best, value, index) => (value > (totals[best] ?? 0) ? index : best),
    0,
  );
  const peak = days[peakIndex];
  const shown = active === null ? null : (days[active] ?? null);

  return (
    <Box sx={{ position: "relative" }}>
      <svg
        viewBox={`0 0 ${String(width)} ${String(height)}`}
        role="img"
        aria-label={`Hosting and AI cost per day over ${String(days.length)} days, ${formatUsd(total)} in total${
          peak === undefined
            ? ""
            : `, highest on ${formatDay(peak.date)} at ${formatUsd(totals[peakIndex] ?? 0)}`
        }. The same figures are in the table below.`}
        style={{ width: "100%", height: "auto", display: "block" }}
      >
        <Gridlines ticks={[0, maximum / 2, maximum]} y={y} width={width} />
        {days.map((day, index) => {
          const value = totals[index] ?? 0;
          const x = MARGIN.left + index * slot + (slot - barWidth) / 2;
          const barHeight = Math.max(value > 0 ? 2 : 0, MARGIN.top + innerHeight - y(value));
          // Weekly labels counted back from today, so today's is always there
          // and no two labels ever sit on top of each other.
          const labelled = (days.length - 1 - index) % 7 === 0;
          return (
            <g key={day.date}>
              <rect
                x={x}
                y={MARGIN.top + innerHeight - barHeight}
                width={barWidth}
                height={barHeight}
                rx={Math.min(3, barWidth / 2)}
                fill={SERIES.bars}
                opacity={day.partial ? 0.4 : active === null || active === index ? 1 : 0.55}
              />
              {/* A wider invisible target than the column, so a thin one is still easy to hit or tap. */}
              <rect
                x={MARGIN.left + index * slot}
                y={MARGIN.top}
                width={slot}
                height={innerHeight}
                fill="transparent"
                onMouseEnter={() => setActive(index)}
                onMouseLeave={() => setActive(null)}
                onClick={() => setActive(index)}
              />
              {labelled && (
                <text
                  x={x + barWidth / 2}
                  y={height - 8}
                  textAnchor="middle"
                  fontSize={11}
                  fill={AXIS_TEXT}
                >
                  {formatDay(day.date)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {shown !== null && active !== null && (
        <Box
          role="status"
          sx={{
            ...tooltipSx,
            left: `${String(Math.min(78, Math.max(22, ((MARGIN.left + active * slot + slot / 2) / width) * 100)))}%`,
            transform: "translateX(-50%)",
          }}
        >
          {formatDay(shown.date)}: {formatUsd(shown.hostingUsd + shown.aiUsd)}
          {shown.partial ? " so far today" : ""}
        </Box>
      )}
    </Box>
  );
}

/**
 * Spend piling up across the month. Up to today it is a stack of hosting and
 * AI whose top edge is the total; after today the same stack continues paler,
 * with a dashed total line and a shaded band for where the month most likely
 * ends. Cumulative, because the question it answers is "where will the total
 * end up".
 */
export function MonthStackChart({
  projection,
}: {
  readonly projection: MonthProjection;
}): ReactElement {
  const { width, height } = useCanvas();
  const [active, setActive] = useState<number | null>(null);
  const { days, todayIndex, forecast } = projection;
  const last = days.length - 1;
  const hosting = projection.actualHostingUsd;
  const totals = projection.actualHostingUsd.map(
    (value, index) => value + (projection.actualAiUsd[index] ?? 0),
  );

  const innerWidth = width - MARGIN.left - MARGIN.right;
  const innerHeight = height - MARGIN.top - MARGIN.bottom;
  const ceiling = niceMaximum(Math.max(forecast?.highEndUsd ?? 0, projection.spentSoFarUsd, 0.01));
  const x = (index: number): number => MARGIN.left + (index / Math.max(1, last)) * innerWidth;
  const y = (value: number): number =>
    MARGIN.top + innerHeight - (Math.min(value, ceiling) / ceiling) * innerHeight;

  const line = (values: readonly number[], from: number): string =>
    values
      .map(
        (value, index) =>
          `${index === 0 ? "M" : "L"}${String(x(from + index))},${String(y(value))}`,
      )
      .join(" ");
  const area = (upper: readonly number[], lower: readonly number[], from: number): string =>
    `${line(upper, from)} ${lower
      .map((value, index) => `L${String(x(from + index))},${String(y(value))}`)
      .reverse()
      .join(" ")} Z`;

  // The future starts from today's point, so the paler stack joins the solid one.
  const futureHosting =
    forecast === null ? [] : [hosting[todayIndex] ?? 0, ...forecast.expectedHostingUsd];
  const futureTotal =
    forecast === null
      ? []
      : [
          totals[todayIndex] ?? 0,
          ...forecast.expectedHostingUsd.map(
            (value, index) => value + (forecast.expectedAiUsd[index] ?? 0),
          ),
        ];
  const bandLow = forecast === null ? [] : [totals[todayIndex] ?? 0, ...forecast.lowUsd];
  const bandHigh = forecast === null ? [] : [totals[todayIndex] ?? 0, ...forecast.highUsd];
  // The last day of the month has no days after it to draw, only a better guess at its own end.
  const futureStart = todayIndex;
  const drawsFuture = forecast !== null && todayIndex < last;

  const monthName = (index: number): string => formatDay(days[index] ?? "");
  const shownIndex = active;
  const shownText = ((): string | null => {
    if (shownIndex === null) {
      return null;
    }
    if (shownIndex <= todayIndex) {
      return `${monthName(shownIndex)}: ${formatUsd(totals[shownIndex] ?? 0)} so far (hosting ${formatUsd(hosting[shownIndex] ?? 0)}, AI ${formatUsd(projection.actualAiUsd[shownIndex] ?? 0)})`;
    }
    if (forecast === null) {
      return null;
    }
    const step = shownIndex - todayIndex - 1;
    const expected = (forecast.expectedHostingUsd[step] ?? 0) + (forecast.expectedAiUsd[step] ?? 0);
    return `${monthName(shownIndex)}: about ${formatUsd(expected)} expected (${formatUsd(forecast.lowUsd[step] ?? 0)} to ${formatUsd(forecast.highUsd[step] ?? 0)})`;
  })();

  const summary =
    forecast === null
      ? `${formatUsd(projection.spentSoFarUsd)} spent so far this month; there is too little history to forecast the rest.`
      : `${formatUsd(projection.spentSoFarUsd)} spent so far this month, expected to end near ${formatUsd(forecast.expectedEndUsd)}, most likely between ${formatUsd(forecast.lowEndUsd)} and ${formatUsd(forecast.highEndUsd)}.`;

  return (
    <Box sx={{ position: "relative" }}>
      <svg
        viewBox={`0 0 ${String(width)} ${String(height)}`}
        role="img"
        aria-label={`Hosting and AI cost added up across the month, hosting and AI stacked with the total as the top of the stack. ${summary} The same figures are in the table below.`}
        style={{ width: "100%", height: "auto", display: "block", touchAction: "pan-y" }}
      >
        <Gridlines ticks={[0, ceiling / 2, ceiling]} y={y} width={width} />
        {drawsFuture && (
          <>
            <path d={area(bandHigh, bandLow, futureStart)} fill={SERIES.band} opacity={0.35} />
            <path
              d={area(
                futureHosting,
                futureHosting.map(() => 0),
                futureStart,
              )}
              fill={SERIES.hosting}
              opacity={0.28}
            />
            <path
              d={area(futureTotal, futureHosting, futureStart)}
              fill={SERIES.ai}
              opacity={0.28}
            />
          </>
        )}
        <path
          d={area(
            hosting,
            hosting.map(() => 0),
            0,
          )}
          fill={SERIES.hosting}
          opacity={0.92}
        />
        <path d={area(totals, hosting, 0)} fill={SERIES.ai} opacity={0.92} />
        <path
          d={line(totals, 0)}
          fill="none"
          stroke={SERIES.total}
          strokeWidth={2}
          strokeLinejoin="round"
        />
        {drawsFuture && (
          <path
            d={line(futureTotal, futureStart)}
            fill="none"
            stroke={SERIES.total}
            strokeWidth={2}
            strokeDasharray="5 4"
            strokeLinecap="round"
          />
        )}
        {drawsFuture && (
          <line
            x1={x(todayIndex)}
            x2={x(todayIndex)}
            y1={MARGIN.top}
            y2={MARGIN.top + innerHeight}
            stroke={SERIES.total}
            strokeDasharray="2 3"
            opacity={0.4}
          />
        )}
        <circle
          cx={x(todayIndex)}
          cy={y(totals[todayIndex] ?? 0)}
          r={5}
          fill={SERIES.total}
          stroke="#fff"
          strokeWidth={2}
        />
        <text
          x={x(todayIndex) - 8}
          y={y(totals[todayIndex] ?? 0) - 12}
          textAnchor={todayIndex < 4 ? "start" : "end"}
          fontSize={11}
          fill={SERIES.total}
        >
          {formatUsd(projection.spentSoFarUsd)} so far
        </text>
        {forecast !== null && (
          <>
            <circle
              cx={x(last)}
              cy={y(forecast.expectedEndUsd)}
              r={5}
              fill="#fff"
              stroke={SERIES.total}
              strokeWidth={2}
            />
            <text
              x={x(last) - 8}
              y={y(forecast.highEndUsd) - 8}
              textAnchor="end"
              fontSize={11}
              fill={SERIES.total}
            >
              about {formatUsd(forecast.expectedEndUsd)} expected
            </text>
          </>
        )}
        <text x={MARGIN.left} y={height - 8} fontSize={11} fill={AXIS_TEXT}>
          {monthName(0)}
        </text>
        <text
          x={width - MARGIN.right}
          y={height - 8}
          textAnchor="end"
          fontSize={11}
          fill={AXIS_TEXT}
        >
          {monthName(last)}
        </text>
        {days.map((day, index) => (
          // One slim, invisible target per day for the hover or tap readout.
          <rect
            key={day}
            x={x(index) - innerWidth / Math.max(1, last) / 2}
            y={MARGIN.top}
            width={innerWidth / Math.max(1, last)}
            height={innerHeight}
            fill="transparent"
            onMouseEnter={() => setActive(index)}
            onMouseLeave={() => setActive(null)}
            onClick={() => setActive(index)}
          />
        ))}
      </svg>
      {shownText !== null && (
        <Box
          role="status"
          sx={{
            ...tooltipSx,
            left: "50%",
            transform: "translateX(-50%)",
            maxWidth: "100%",
            whiteSpace: "normal",
            textAlign: "center",
          }}
        >
          {shownText}
        </Box>
      )}
    </Box>
  );
}

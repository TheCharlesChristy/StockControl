import {
  Box,
  Button,
  Chip,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import {
  USAGE_MINIMUM_GROUP,
  usageStatisticsAudiences,
  type UsageStatisticsAudience,
  type UsageSuggestion,
  type UsageSuggestionSeverity,
  type UsageTaskRow,
} from "@stockcontrol/contracts";
import { useState, type ReactElement } from "react";
import { useSearchParams } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import {
  EmptyState,
  ErrorState,
  LoadingRows,
  StatTile,
  StatTileGrid,
} from "../../components/DataStates";
import { useWindowDays, WindowPicker } from "./WindowPicker";
import { PageActions } from "../../layout/PageChrome";

const audienceLabels: Readonly<Record<UsageStatisticsAudience, string>> = {
  all: "Everyone",
  Engineer: "Engineers",
  Office: "Office and Admin",
};

const severityLabels: Readonly<Record<UsageSuggestionSeverity, string>> = {
  high: "Fix first",
  medium: "Worth fixing",
  low: "Keep an eye on",
};

const severityColours: Readonly<Record<UsageSuggestionSeverity, "error" | "warning" | "default">> =
  { high: "error", medium: "warning", low: "default" };

const formatSeconds = (seconds: number | null): string => {
  if (seconds === null) return "—";
  return seconds < 60
    ? `${String(seconds)}s`
    : `${String(Math.floor(seconds / 60))}m ${String(seconds % 60)}s`;
};

function useAudience(): UsageStatisticsAudience {
  const [params] = useSearchParams();
  const raw = params.get("audience");
  return usageStatisticsAudiences.find((candidate) => candidate === raw) ?? "all";
}

function AudiencePicker({ value }: { readonly value: UsageStatisticsAudience }): ReactElement {
  const [, setParams] = useSearchParams();

  return (
    <TextField
      select
      size="small"
      label="Who"
      value={value}
      onChange={(event) =>
        setParams(
          (current) => {
            const next = new URLSearchParams(current);
            next.set("audience", event.target.value);
            return next;
          },
          { replace: true },
        )
      }
      sx={{ minWidth: 170 }}
    >
      {usageStatisticsAudiences.map((audience) => (
        <MenuItem key={audience} value={audience}>
          {audienceLabels[audience]}
        </MenuItem>
      ))}
    </TextField>
  );
}

function SuggestionRow({ suggestion }: { readonly suggestion: UsageSuggestion }): ReactElement {
  const [copied, setCopied] = useState(false);

  const copy = (): void => {
    navigator.clipboard
      .writeText(suggestion.brief)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => undefined);
  };

  return (
    <Box
      component="li"
      sx={{
        display: "grid",
        gridTemplateColumns: { xs: "1fr", sm: "1fr auto" },
        gap: 1.5,
        py: 2,
        borderTop: 1,
        borderColor: "divider",
        "&:first-of-type": { borderTop: 0 },
      }}
    >
      <Box>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
          <Chip
            size="small"
            label={severityLabels[suggestion.severity]}
            color={severityColours[suggestion.severity]}
            variant={suggestion.severity === "low" ? "outlined" : "filled"}
          />
        </Stack>
        <Typography variant="h4" component="h3" sx={{ fontSize: "1.05rem" }}>
          {suggestion.title}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {suggestion.seen}
        </Typography>
        <Typography variant="body2" sx={{ mt: 0.5 }}>
          <strong>Try this:</strong> {suggestion.suggestion}
        </Typography>
      </Box>
      <Box>
        <Button variant="outlined" size="small" onClick={copy} sx={{ minHeight: 40 }}>
          {copied ? "Copied" : "Copy as a brief"}
        </Button>
      </Box>
    </Box>
  );
}

function TasksTable({ tasks }: { readonly tasks: readonly UsageTaskRow[] }): ReactElement {
  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 2.5, overflowX: "auto" }}>
      <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
        Everyday jobs
      </Typography>
      <Table size="small" aria-label="How often everyday jobs are finished, and how long they take">
        <TableHead>
          <TableRow>
            <TableCell>Job</TableCell>
            <TableCell align="right">Started</TableCell>
            <TableCell align="right">Finished</TableCell>
            <TableCell align="right">Left</TableCell>
            <TableCell align="right">Usual time</TableCell>
            <TableCell align="right">On a phone</TableCell>
            <TableCell align="right">On a computer</TableCell>
            <TableCell align="right">Aim</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {tasks.map((task) => (
            <TableRow key={task.task}>
              <TableCell>{task.label}</TableCell>
              <TableCell align="right">{task.started}</TableCell>
              <TableCell align="right">{task.finished}</TableCell>
              <TableCell align="right">{task.gaveUp}</TableCell>
              <TableCell align="right">{formatSeconds(task.medianSeconds)}</TableCell>
              <TableCell align="right">{formatSeconds(task.phoneSeconds)}</TableCell>
              <TableCell align="right">{formatSeconds(task.desktopSeconds)}</TableCell>
              <TableCell align="right">{formatSeconds(task.targetSeconds)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Paper>
  );
}

const percentText = (value: number | null): string =>
  value === null ? "Not enough yet" : `${String(value)}%`;

/**
 * For the Maintainer only. Every figure is a count of anonymous events, and
 * the response has no field that names a person, so there is nothing here to
 * rank a colleague by however the screen is changed.
 */
export function UsageStatisticsTab(): ReactElement {
  const api = useApi();
  const days = useWindowDays(30);
  const audience = useAudience();
  const report = useResource((signal) => api.getUsageStatistics(days, audience, signal), {
    rememberAs: `usage-statistics:${String(days)}:${audience}`,
  });
  const data = report.data;

  return (
    <Box>
      <PageActions>
        <Stack direction="row" spacing={1.5}>
          <AudiencePicker value={audience} />
          <WindowPicker value={days} />
        </Stack>
      </PageActions>
      <Typography color="text.secondary" sx={{ mb: 2.5, maxWidth: 720 }}>
        Anonymous counts of screens, buttons and task times. It never shows who did what.
      </Typography>
      {report.status === "error" && report.error !== undefined && (
        <ErrorState error={report.error} onRetry={report.reload} />
      )}
      {report.status === "loading" && data === undefined && <LoadingRows rows={6} />}
      {data !== undefined && !data.available && (
        <EmptyState
          title="Nothing counted yet"
          description="Figures appear once people have used the app for a while with counting switched on."
        />
      )}
      {data?.available === true && (
        <>
          <StatTileGrid>
            <StatTile
              label="Visits"
              value={data.visits.toLocaleString()}
              caption={
                data.phonePercent === null ? undefined : `${String(data.phonePercent)}% on phones`
              }
            />
            <StatTile
              label="Jobs finished"
              value={data.tasksFinished.toLocaleString()}
              caption={`of ${data.tasksStarted.toLocaleString()} started`}
            />
            <StatTile
              label="Given up halfway"
              value={percentText(data.gaveUpPercent)}
              {...(data.previousGaveUpPercent === null
                ? {}
                : { caption: `was ${String(data.previousGaveUpPercent)}% before` })}
              tone={data.gaveUpPercent !== null && data.gaveUpPercent >= 20 ? "warning" : "neutral"}
            />
            <StatTile
              label="Slowest everyday job"
              value={data.slowestTask === null ? "—" : formatSeconds(data.slowestTask.seconds)}
              {...(data.slowestTask === null ? {} : { caption: data.slowestTask.label })}
            />
          </StatTileGrid>

          <Paper variant="outlined" sx={{ p: 2, my: 2.5 }}>
            <Typography variant="h4" component="h2">
              Fix these first
            </Typography>
            {data.suggestions.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Nothing stands out. The app is being used without anything repeatedly going wrong.
              </Typography>
            ) : (
              <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, mt: 1 }}>
                {data.suggestions.map((suggestion) => (
                  <SuggestionRow key={suggestion.id} suggestion={suggestion} />
                ))}
              </Box>
            )}
          </Paper>

          {data.tasks.length > 0 && <TasksTable tasks={data.tasks} />}

          <Typography variant="caption" color="text.secondary">
            Nothing here names a person. Anything counted fewer than {USAGE_MINIMUM_GROUP} times is
            left out, so a figure can never point at one colleague. Opening this page never makes an
            AI request.
          </Typography>
        </>
      )}
    </Box>
  );
}

import CheckRounded from "@mui/icons-material/CheckRounded";
import ErrorOutlineRounded from "@mui/icons-material/ErrorOutlineRounded";
import HourglassTopRounded from "@mui/icons-material/HourglassTopRounded";
import { Box, CircularProgress, Stack, Typography } from "@mui/material";
import type { AssistantStepView } from "@stockcontrol/contracts";
import type { ReactElement } from "react";

const icon = (status: AssistantStepView["status"]): ReactElement => {
  switch (status) {
    case "running":
      return <CircularProgress size={14} thickness={5} aria-label="Working" />;
    case "done":
      return <CheckRounded sx={{ fontSize: 16 }} color="success" aria-label="Done" />;
    case "awaiting_confirmation":
      return (
        <HourglassTopRounded sx={{ fontSize: 16 }} color="warning" aria-label="Waiting for you" />
      );
    case "failed":
      return <ErrorOutlineRounded sx={{ fontSize: 16 }} color="error" aria-label="Did not work" />;
  }
};

/**
 * What the assistant looked at or proposed while answering, as quiet lines
 * above the answer. They are there so a figure can be traced to the lookup it
 * came from, not to ask anything of the reader.
 */
export function StepList({
  steps,
}: {
  readonly steps: readonly AssistantStepView[];
}): ReactElement | null {
  const visible = steps.filter((step) => step.id !== "error");
  if (visible.length === 0) return null;
  return (
    <Stack
      component="ul"
      spacing={0.25}
      sx={{ listStyle: "none", m: 0, mb: 1, p: 0 }}
      aria-label="What the assistant looked at"
    >
      {visible.map((step) => (
        <Stack key={step.id} component="li" direction="row" spacing={1} alignItems="center">
          <Box sx={{ display: "flex", width: 18, justifyContent: "center", flexShrink: 0 }}>
            {icon(step.status)}
          </Box>
          <Typography variant="caption" color="text.secondary">
            {step.label}
            {step.detail !== null && step.detail.length > 0 ? ` — ${step.detail}` : ""}
          </Typography>
        </Stack>
      ))}
    </Stack>
  );
}

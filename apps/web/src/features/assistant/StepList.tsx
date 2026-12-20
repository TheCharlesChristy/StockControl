import CheckRounded from "@mui/icons-material/CheckRounded";
import ChevronRightRounded from "@mui/icons-material/ChevronRightRounded";
import ErrorOutlineRounded from "@mui/icons-material/ErrorOutlineRounded";
import HourglassTopRounded from "@mui/icons-material/HourglassTopRounded";
import { Box, ButtonBase, CircularProgress, Collapse, Stack, Typography } from "@mui/material";
import type { AssistantStepView } from "@stockcontrol/contracts";
import { useState, type ReactElement } from "react";

import { shimmerSx } from "./motion";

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

export const describeSteps = (count: number): string =>
  `Looked at ${String(count)} ${count === 1 ? "thing" : "things"}`;

/**
 * What the assistant looked at or proposed while answering. While it is still
 * working this is one quiet line saying what it is doing now; once it has
 * answered it folds into "Looked at 2 things", which opens to the lookups so a
 * figure can still be traced to where it came from. A step that failed is left
 * open, because that is the one a person needs to see.
 */
export function StepList({
  steps,
  working,
}: {
  readonly steps: readonly AssistantStepView[];
  /** True while the reply is still being written. */
  readonly working: boolean;
}): ReactElement | null {
  const visible = steps.filter((step) => step.id !== "error");
  const anyFailed = visible.some((step) => step.status === "failed");
  const [open, setOpen] = useState(false);
  if (visible.length === 0) return null;

  const current = working
    ? [...visible].reverse().find((step) => step.status === "running")
    : undefined;
  if (current !== undefined) {
    return (
      <Typography role="status" variant="body2" sx={{ ...shimmerSx, mb: 1, fontWeight: 600 }}>
        {current.label}…
      </Typography>
    );
  }

  const expanded = open || anyFailed;
  return (
    <Box sx={{ mb: 1 }}>
      <ButtonBase
        onClick={() => {
          setOpen((existing) => !existing);
        }}
        aria-expanded={expanded}
        sx={{
          gap: 0.5,
          color: "text.secondary",
          borderRadius: 1,
          typography: "body2",
          alignItems: "center",
          minHeight: 28,
        }}
      >
        <ChevronRightRounded
          fontSize="small"
          sx={{ transition: "transform 150ms", transform: expanded ? "rotate(90deg)" : "none" }}
        />
        {describeSteps(visible.length)}
      </ButtonBase>
      <Collapse in={expanded} unmountOnExit>
        <Stack
          component="ul"
          spacing={0.25}
          sx={{
            listStyle: "none",
            m: 0,
            mt: 0.5,
            ml: 1,
            pl: 1.5,
            borderLeft: 2,
            borderColor: "divider",
          }}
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
      </Collapse>
    </Box>
  );
}

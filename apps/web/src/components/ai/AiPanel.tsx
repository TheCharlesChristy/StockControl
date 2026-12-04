import AutoAwesomeRounded from "@mui/icons-material/AutoAwesomeRounded";
import { Alert, Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import type { AiCostView, AiStatusResponse } from "@stockcontrol/contracts";
import { useCallback, type ReactElement, type ReactNode } from "react";

import type { ApiError } from "../../api/ApiClient";
import { useApi, useResource } from "../../api/ApiContext";
import { useCapability } from "../../auth/useCapability";
import type { AiAction } from "./use-ai-action";

export function formatUsd(value: number): string {
  if (value > 0 && value < 0.01) {
    return "less than $0.01";
  }
  return `$${value.toFixed(2)}`;
}

/*
 * A refused question comes back as "Validation failed" with the real reason
 * ("Type your question first.") in the field errors. Showing only the banner
 * left a stockroom with nothing to act on, so the field's own sentence wins.
 */
function failureText(error: ApiError): string {
  const [first] = Object.values(error.errors ?? {}).flat();
  return first ?? error.message;
}

/** What one press cost, said in the same place the answer appears. */
export function AiCostLine({ cost }: { readonly cost: AiCostView }): ReactElement {
  return (
    <Typography variant="caption" color="text.secondary">
      {cost.priced
        ? `That press used about ${formatUsd(cost.estimatedCostUsd)} of AI credit (an estimate, not an invoice).`
        : "That press used AI credit, but this model's price is not known, so no cost is shown."}
    </Typography>
  );
}

interface AiPanelProps<Result> {
  readonly title: string;
  readonly description: string;
  /** What leaves the building when the button is pressed, in a stockroom's words. */
  readonly sends: string;
  readonly buttonLabel: string;
  readonly action: AiAction<Result>;
  /** True when the button has nothing to work with yet, such as an empty question. */
  readonly disabled?: boolean;
  readonly inputs?: ReactNode;
  readonly renderResult: (result: Result) => ReactNode;
  readonly costOf: (result: Result) => AiCostView;
}

/**
 * The one shape every AI feature shares: say what will be sent and where,
 * wait for a press, show the answer and what the press cost.
 *
 * Status is read on mount because it is free; it is what lets the panel say
 * "this will go to <host>" and refuse to offer a button that the server would
 * refuse anyway. Nothing here sends anything until the button is clicked.
 */
export function AiPanel<Result>({
  title,
  description,
  sends,
  buttonLabel,
  action,
  disabled = false,
  inputs,
  renderResult,
  costOf,
}: AiPanelProps<Result>): ReactElement | null {
  const api = useApi();
  const allowed = useCapability("useAi");
  const loadStatus = useCallback((signal: AbortSignal) => api.aiStatus(signal), [api]);
  const status = useResource(loadStatus);

  if (!allowed) {
    return null;
  }

  const info: AiStatusResponse | undefined = status.data;
  const running = action.state.phase === "running";
  const notConfigured = info !== undefined && !info.enabled;
  const limitReached = info?.limitReached === true;
  const blocked = info === undefined || notConfigured || limitReached;

  return (
    <Box
      component="section"
      aria-label={title}
      sx={{ border: 1, borderColor: "divider", borderRadius: 2, p: 2 }}
    >
      <Stack spacing={1.5}>
        <Box>
          <Typography variant="h4" component="h2">
            {title}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {description}
          </Typography>
        </Box>

        {notConfigured && (
          <Alert severity="info">
            AI is not switched on for this installation. An administrator can set it up with an AI
            provider.
          </Alert>
        )}
        {limitReached && (
          <Alert severity="warning">
            This month&apos;s AI spending limit has been reached, so AI is paused until next month.
          </Alert>
        )}

        {inputs}

        {info?.enabled === true && (
          <Typography variant="caption" color="text.secondary">
            {`Pressing the button sends ${sends} to ${info.providerHost ?? "the AI provider"} (${info.model ?? "model not named"}) and may use AI credit. ${
              info.monthlyLimitUsd === null
                ? `Spent this month: ${formatUsd(info.monthSpendUsd)}.`
                : `Spent this month: ${formatUsd(info.monthSpendUsd)} of ${formatUsd(info.monthlyLimitUsd)}.`
            }`}
          </Typography>
        )}

        <Box>
          <Button
            variant="contained"
            startIcon={
              running ? <CircularProgress size={16} color="inherit" /> : <AutoAwesomeRounded />
            }
            disabled={blocked || disabled || running}
            onClick={action.press}
          >
            {running ? "Working…" : buttonLabel}
          </Button>
        </Box>

        <Box aria-live="polite">
          {action.state.phase === "failed" && (
            <Alert severity="error">{failureText(action.state.error)}</Alert>
          )}
          {action.state.phase === "done" && (
            <Stack spacing={1.5}>
              {renderResult(action.state.result)}
              <AiCostLine cost={costOf(action.state.result)} />
            </Stack>
          )}
        </Box>
      </Stack>
    </Box>
  );
}

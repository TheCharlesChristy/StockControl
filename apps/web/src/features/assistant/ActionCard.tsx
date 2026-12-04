import { Box, Button, Chip, CircularProgress, Paper, Stack, Typography } from "@mui/material";
import type { AssistantActionView } from "@stockcontrol/contracts";
import type { ReactElement } from "react";

const statusChip = (status: AssistantActionView["status"]): ReactElement | null => {
  switch (status) {
    case "Confirmed":
      return <Chip size="small" color="success" label="Done" />;
    case "Cancelled":
      return <Chip size="small" label="Cancelled" />;
    case "Expired":
      return <Chip size="small" label="Not confirmed in time" />;
    case "Failed":
      return <Chip size="small" color="error" label="Did not go through" />;
    case "Pending":
      return null;
  }
};

interface ActionCardProps {
  readonly action: AssistantActionView;
  readonly working: boolean;
  readonly onDecide: (decision: "confirm" | "cancel") => void;
}

/**
 * A change the assistant has proposed. It says what will happen in names a
 * stockroom would use, and nothing happens until Confirm is pressed. The same
 * card keeps showing what became of it, so a scroll back through the chat still
 * says what was changed and by whom pressing what.
 */
export function ActionCard({ action, working, onDecide }: ActionCardProps): ReactElement {
  const pending = action.status === "Pending";
  return (
    <Paper
      variant="outlined"
      role="group"
      aria-label="Proposed change"
      sx={{
        p: 2,
        borderColor: pending ? "warning.main" : "divider",
        borderWidth: pending ? 2 : 1,
        bgcolor: pending ? "rgba(237,108,2,0.04)" : "background.paper",
      }}
    >
      <Stack spacing={1}>
        <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
          <Typography variant="overline" color={pending ? "warning.dark" : "text.secondary"}>
            {pending ? "Proposed change — waiting for you" : "Proposed change"}
          </Typography>
          {statusChip(action.status)}
        </Stack>
        <Typography sx={{ fontWeight: 700 }}>{action.summary}</Typography>
        {action.details.length > 0 && (
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {action.details.map((line) => (
              <li key={line}>
                <Typography variant="body2" color="text.secondary">
                  {line}
                </Typography>
              </li>
            ))}
          </Box>
        )}
        {action.outcome !== null && (
          <Typography
            variant="body2"
            color={action.status === "Failed" ? "error" : "text.secondary"}
          >
            {action.outcome}
          </Typography>
        )}
        {pending && (
          <Stack direction="row" spacing={1.25} alignItems="center">
            <Button
              variant="contained"
              disabled={working}
              onClick={() => {
                onDecide("confirm");
              }}
              startIcon={working ? <CircularProgress size={16} color="inherit" /> : undefined}
            >
              Confirm
            </Button>
            <Button
              variant="outlined"
              color="inherit"
              disabled={working}
              onClick={() => {
                onDecide("cancel");
              }}
            >
              Cancel
            </Button>
            <Typography variant="caption" color="text.secondary">
              Nothing changes until you confirm.
            </Typography>
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}

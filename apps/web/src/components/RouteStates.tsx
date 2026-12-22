import ConstructionRounded from "@mui/icons-material/ConstructionRounded";
import ErrorOutlineRounded from "@mui/icons-material/ErrorOutlineRounded";
import LockOutlined from "@mui/icons-material/LockOutlined";
import SearchOffRounded from "@mui/icons-material/SearchOffRounded";
import { Alert, Box, Button, CircularProgress, Paper, Stack, Typography } from "@mui/material";
import type { ReactElement, ReactNode } from "react";
import { useNavigate } from "react-router-dom";

import { usePageChrome } from "../layout/PageChrome";

interface StatePanelProps {
  readonly title: string;
  readonly description: string;
  readonly icon: ReactNode;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
}

function StatePanel({
  title,
  description,
  icon,
  actionLabel,
  onAction,
}: StatePanelProps): ReactElement {
  /* The frame names most pages itself, and a page has one main heading. */
  const named = usePageChrome()?.named === true;

  return (
    <Paper
      variant="outlined"
      sx={{
        width: "100%",
        maxWidth: 680,
        mx: "auto",
        p: { xs: 3, sm: 5 },
      }}
    >
      <Stack spacing={2} alignItems="flex-start">
        <Box
          sx={{
            display: "grid",
            placeItems: "center",
            width: 48,
            height: 48,
            color: "primary.main",
            bgcolor: "primary.light",
            borderRadius: 2.5,
          }}
        >
          {icon}
        </Box>
        <Typography component={named ? "h2" : "h1"} variant="h2">
          {title}
        </Typography>
        <Typography color="text.secondary" sx={{ maxWidth: 560, lineHeight: 1.7 }}>
          {description}
        </Typography>
        {actionLabel !== undefined && onAction !== undefined && (
          <Button variant="contained" onClick={onAction}>
            {actionLabel}
          </Button>
        )}
      </Stack>
    </Paper>
  );
}

export function FullPageLoading(): ReactElement {
  return (
    <Box
      role="status"
      aria-live="polite"
      sx={{
        minHeight: "100dvh",
        display: "grid",
        placeItems: "center",
        bgcolor: "background.default",
        p: 3,
      }}
    >
      <Stack spacing={2} alignItems="center">
        <CircularProgress size={36} thickness={4.5} aria-hidden="true" />
        <Typography color="text.secondary" fontWeight={700}>
          Opening StockControl…
        </Typography>
      </Stack>
    </Box>
  );
}

export function LoadingPage(): ReactElement {
  return (
    <Box sx={{ py: { xs: 6, md: 10 } }}>
      <Stack role="status" aria-live="polite" spacing={2} alignItems="center">
        <CircularProgress size={36} aria-hidden="true" />
        <Typography color="text.secondary">Loading…</Typography>
      </Stack>
    </Box>
  );
}

export function ErrorPage(): ReactElement {
  const navigate = useNavigate();

  return (
    <Box sx={{ py: { xs: 4, md: 8 } }}>
      <Alert severity="error" variant="outlined" sx={{ maxWidth: 680, mx: "auto", mb: 2 }}>
        No stock changes were submitted.
      </Alert>
      <StatePanel
        title="This view could not be loaded"
        description="Try the request again. If the problem continues, go back to Home."
        icon={<ErrorOutlineRounded />}
        actionLabel="Go to Home"
        onAction={() => {
          void navigate("/dashboard");
        }}
      />
    </Box>
  );
}

export function NotFoundPage(): ReactElement {
  const navigate = useNavigate();

  return (
    <Box sx={{ py: { xs: 4, md: 8 } }}>
      <StatePanel
        title="Page not found"
        description="The address may be incorrect, or the page may have moved. Your inventory data has not been changed."
        icon={<SearchOffRounded />}
        actionLabel="Go to Home"
        onAction={() => {
          void navigate("/dashboard");
        }}
      />
    </Box>
  );
}

export function AccessDeniedPage(): ReactElement {
  const navigate = useNavigate();

  return (
    <Box sx={{ py: { xs: 4, md: 8 } }}>
      <StatePanel
        title="Access restricted"
        description="Your current role does not include this section. Ask an Admin if you need access for your work."
        icon={<LockOutlined />}
        actionLabel="Go to Home"
        onAction={() => {
          void navigate("/dashboard");
        }}
      />
    </Box>
  );
}

interface PlaceholderPageProps {
  readonly title: string;
  readonly description: string;
}

export function PlaceholderPage({ title, description }: PlaceholderPageProps): ReactElement {
  return (
    <Box sx={{ py: { xs: 2, md: 4 } }}>
      <StatePanel
        title={title}
        description={`${description} The protected route and responsive workspace are ready for the next vertical slice.`}
        icon={<ConstructionRounded />}
      />
    </Box>
  );
}

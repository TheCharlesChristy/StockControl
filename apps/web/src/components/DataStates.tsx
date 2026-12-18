import ErrorOutlineRounded from "@mui/icons-material/ErrorOutlineRounded";
import InboxRounded from "@mui/icons-material/InboxRounded";
import LockOutlined from "@mui/icons-material/LockOutlined";
import { Alert, AlertTitle, Box, Button, Paper, Skeleton, Stack, Typography } from "@mui/material";
import type { TransactionKind } from "@stockcontrol/contracts";
import { useState, type ReactElement, type ReactNode } from "react";

import type { ApiError } from "../api/ApiClient";
import { usePhone } from "./usePhone";

/**
 * What each kind of movement is called on screen. The stored kind is `Issue`,
 * but the button that performs one says "Take from store", so the history uses
 * the same language — one movement should not have two names depending on
 * which page you are looking at. Every transaction screen reads from here.
 */
export const transactionKindLabels: Readonly<Record<TransactionKind, string>> = {
  Receive: "Receive",
  Issue: "Taken from store",
  Transfer: "Transfer",
  Adjust: "Adjust",
  Reserve: "Reserve",
  Collect: "Collected to site",
  Release: "Reservation released",
  Reversal: "Undone",
};

/** What a kind of place is called beside a balance. */
export function balanceKindLabel(kind: "Store" | "JobSite" | "Van"): string {
  return kind === "Store" ? "Store" : kind === "Van" ? "Van" : "Job site";
}

/** Trims trailing zeros so a table reads "7" and "7.5", not "7.000". */
export function formatQuantity(value: string): string {
  return value.includes(".") ? value.replace(/\.?0+$/u, "") || "0" : value;
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * When a ledger line happened. A booking made without signal is placed in the
 * ledger when it reached the server, but the office should read when the
 * engineer really did it, so both are shown.
 */
export function formatTransactionTime(transaction: {
  readonly occurredAt: string;
  readonly performedOfflineAt?: string | null;
}): string {
  const arrived = formatDateTime(transaction.occurredAt);

  return transaction.performedOfflineAt === undefined || transaction.performedOfflineAt === null
    ? arrived
    : `${arrived} (done offline, ${formatDateTime(transaction.performedOfflineAt)})`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

interface LoadingRowsProps {
  readonly rows?: number | undefined;
  readonly label?: string | undefined;
}

export function LoadingRows({ rows = 5, label = "Loading" }: LoadingRowsProps): ReactElement {
  return (
    <Stack spacing={1} role="status" aria-live="polite" aria-label={label}>
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} variant="rounded" height={index === 0 ? 44 : 36} />
      ))}
    </Stack>
  );
}

interface ErrorStateProps {
  readonly error: ApiError;
  readonly onRetry?: (() => void) | undefined;
}

export function ErrorState({ error, onRetry }: ErrorStateProps): ReactElement {
  const denied = error.isPermissionDenied;

  return (
    <Alert
      severity={denied ? "warning" : "error"}
      icon={denied ? <LockOutlined /> : <ErrorOutlineRounded />}
      role="alert"
      action={
        onRetry === undefined || denied ? undefined : (
          <Button color="inherit" size="small" onClick={onRetry}>
            Try again
          </Button>
        )
      }
    >
      <AlertTitle>{denied ? "Not available to your role" : "Could not load this"}</AlertTitle>
      {error.message}
    </Alert>
  );
}

interface EmptyStateProps {
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode | undefined;
}

export function EmptyState({ title, description, action }: EmptyStateProps): ReactElement {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 3, sm: 5 }, textAlign: "center" }}>
      <Stack spacing={1.5} alignItems="center">
        <Box
          sx={{
            display: "grid",
            placeItems: "center",
            width: 44,
            height: 44,
            color: "text.secondary",
            bgcolor: "action.hover",
            borderRadius: 2.5,
          }}
        >
          <InboxRounded />
        </Box>
        <Typography variant="h3" component="p">
          {title}
        </Typography>
        <Typography color="text.secondary" sx={{ maxWidth: 460 }}>
          {description}
        </Typography>
        {action}
      </Stack>
    </Paper>
  );
}

interface PageHeaderProps {
  readonly eyebrow: string;
  readonly title: string;
  readonly description?: string | undefined;
  readonly leading?: ReactNode | undefined;
  readonly actions?: ReactNode | undefined;
}

export function PageHeader({
  eyebrow,
  title,
  description,
  leading,
  actions,
}: PageHeaderProps): ReactElement {
  const phone = usePhone();
  const [expanded, setExpanded] = useState(false);
  // A paragraph of explanation pushes the real content below the first screen
  // on a phone, so it is folded to two lines with a way to read the rest.
  const foldable = phone && description !== undefined && description.length > 90;
  const folded = foldable && !expanded;
  return (
    <Stack
      direction={{ xs: "column", sm: "row" }}
      spacing={2}
      alignItems={{ xs: "stretch", sm: "flex-end" }}
      justifyContent="space-between"
      useFlexGap
      flexWrap="wrap"
      sx={{ mb: 3 }}
    >
      <Stack direction="row" spacing={1.5} alignItems="center">
        {leading}
        <Box>
          <Typography variant="overline" color="primary.main">
            {eyebrow}
          </Typography>
          <Typography component="h1" variant="h2" sx={{ mt: 0.25 }}>
            {title}
          </Typography>
          {description !== undefined && (
            <Typography
              color="text.secondary"
              sx={{
                mt: 0.75,
                maxWidth: 680,
                ...(folded
                  ? {
                      display: "-webkit-box",
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                    }
                  : {}),
              }}
            >
              {description}
            </Typography>
          )}
          {foldable && (
            <Button
              size="small"
              onClick={() => {
                setExpanded((value) => !value);
              }}
              aria-expanded={expanded}
              sx={{ mt: 0.25, ml: -1, minHeight: 44 }}
            >
              {expanded ? "Less" : "More"}
            </Button>
          )}
        </Box>
      </Stack>
      {/*
       * Wraps rather than forcing every action onto one row: an item with all
       * four stock operations available does not fit a phone otherwise, and a
       * row that overflows its container drags the whole page sideways with it.
       */}
      {actions !== undefined && (
        <Stack direction="row" spacing={1.25} useFlexGap flexWrap="wrap" sx={{ flexShrink: 0 }}>
          {actions}
        </Stack>
      )}
    </Stack>
  );
}

interface StatTileProps {
  readonly label: string;
  readonly value: string;
  readonly caption?: string | undefined;
  readonly tone?: "neutral" | "primary" | "warning" | undefined;
  /** Holds the tile's place, at its final size, while its figure is still being worked out. */
  readonly loading?: boolean | undefined;
  /**
   * On a phone: the figure that matters most, shown first and across the full
   * width instead of as one of a grid of equals.
   */
  readonly featured?: boolean | undefined;
}

/**
 * A row of figures. On a phone they sit two to a row rather than one to a row:
 * four stacked tiles took nearly a whole screen before any real content.
 */
export function StatTileGrid({
  children,
  helpTarget,
}: {
  readonly children: ReactNode;
  readonly helpTarget?: string | undefined;
}): ReactElement {
  return (
    <Box
      data-help-target={helpTarget}
      sx={{
        display: { xs: "grid", sm: "flex" },
        gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
        flexWrap: "wrap",
        gap: { xs: 1.25, sm: 2 },
      }}
    >
      {children}
    </Box>
  );
}

const tones = {
  neutral: { background: "#F7F8FA", foreground: "#3F4858" },
  primary: { background: "#EAF0FC", foreground: "#002477" },
  warning: { background: "#FEF3C7", foreground: "#92400E" },
} as const;

export function StatTile({
  label,
  value,
  caption,
  tone = "neutral",
  loading = false,
  featured = false,
}: StatTileProps): ReactElement {
  const palette = tones[tone];

  return (
    /*
     * Grouped and named so the figure is announced with the thing it counts.
     * Reading "353" on its own tells nobody anything.
     */
    <Paper
      variant="outlined"
      role="group"
      aria-label={label}
      aria-busy={loading}
      sx={{
        p: { xs: 1.5, sm: 2 },
        flex: 1,
        minWidth: { xs: 0, sm: 140 },
        bgcolor: palette.background,
        borderColor: "divider",
        ...(featured ? { gridColumn: { xs: "1 / -1" }, order: { xs: -1, sm: 0 } } : {}),
      }}
    >
      <Typography variant="caption" sx={{ fontWeight: 750, color: palette.foreground }}>
        {label}
      </Typography>
      <Typography variant="h3" component="p" sx={{ mt: 0.5, color: palette.foreground }}>
        {loading ? <Skeleton width="60%" aria-label="Loading" /> : value}
      </Typography>
      {caption !== undefined && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
          {caption}
        </Typography>
      )}
    </Paper>
  );
}

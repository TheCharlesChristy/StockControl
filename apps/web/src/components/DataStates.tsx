import ErrorOutlineRounded from "@mui/icons-material/ErrorOutlineRounded";
import InboxRounded from "@mui/icons-material/InboxRounded";
import LockOutlined from "@mui/icons-material/LockOutlined";
import { Alert, AlertTitle, Box, Button, Paper, Skeleton, Stack, Typography } from "@mui/material";
import type { TransactionKind } from "@stockcontrol/contracts";
import type { ReactElement, ReactNode } from "react";

import type { ApiError } from "../api/ApiClient";
import { colours } from "../theme";
import { evenOnPhoneSx } from "./even-buttons";

/**
 * What each kind of movement is called on screen. The stored kind is `Issue`,
 * but the button that performs one says "Take from store", so the history uses
 * the same language — one movement should not have two names depending on
 * which page you are looking at. Every transaction screen reads from here.
 */
export const transactionKindLabels: Readonly<Record<TransactionKind, string>> = {
  Receive: "Stock added",
  Issue: "Taken from store",
  Transfer: "Moved",
  Adjust: "Count fixed",
  Reserve: "Set aside",
  Collect: "Taken to site",
  Release: "Set-aside freed",
  Reversal: "Undone",
};

/** What a kind of place is called beside a balance. */
export function balanceKindLabel(kind: "Store" | "JobSite" | "Van"): string {
  return kind === "Store" ? "Store" : kind === "Van" ? "Van" : "Job site";
}

/*
 * "ea" says nothing a bare number does not, and "5 ea" reads as a code. A
 * measured part keeps its unit, because 5 m and 5 lengths are different asks.
 */
const COUNTED_UNITS = new Set(["ea", "each"]);

/** A quantity as somebody would say it: "109", "5 m", "1,143". */
export function formatAmount(value: string, unit?: string): string {
  const [whole = "", decimals] = formatQuantity(value).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+$)/gu, ",");
  const amount = decimals === undefined ? grouped : `${grouped}.${decimals}`;

  return unit === undefined || COUNTED_UNITS.has(unit.toLowerCase()) ? amount : `${amount} ${unit}`;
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
  readonly title: string;
  /** What tells this one apart from others like it: its customer, its code. Not instructions. */
  readonly detail?: ReactNode | undefined;
  readonly leading?: ReactNode | undefined;
  readonly actions?: ReactNode | undefined;
}

/**
 * The top of a page about one thing. Pages with one fixed name (Stock, Jobs)
 * are named by the frame instead and only fill in their `PageActions`.
 */
export function PageHeader({ title, detail, leading, actions }: PageHeaderProps): ReactElement {
  return (
    <Stack
      direction={{ xs: "column", sm: "row" }}
      alignItems={{ xs: "stretch", sm: "center" }}
      justifyContent="space-between"
      useFlexGap
      flexWrap="wrap"
      columnGap={3}
      rowGap={1.5}
      sx={{ mb: 2.5 }}
    >
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
        {leading}
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" variant="h1" sx={{ overflowWrap: "anywhere" }}>
            {title}
          </Typography>
          {detail !== undefined && (
            <Typography component="div" color="text.secondary" sx={{ mt: 0.5, maxWidth: 720 }}>
              {detail}
            </Typography>
          )}
        </Box>
      </Stack>
      {/*
       * Wraps rather than forcing every action onto one row: an item with all
       * four stock operations available does not fit a phone otherwise, and a
       * row that overflows its container drags the whole page sideways with it.
       */}
      {actions !== undefined && (
        <Stack
          direction="row"
          spacing={1.25}
          useFlexGap
          flexWrap="wrap"
          sx={{ flexShrink: 0, ...evenOnPhoneSx }}
        >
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
  neutral: { background: "#FFFFFF", foreground: colours.ink },
  primary: { background: colours.bluePale, foreground: colours.ink },
  warning: { background: colours.amberPale, foreground: colours.ink },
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

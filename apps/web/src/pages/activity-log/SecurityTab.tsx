import {
  Box,
  Chip,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import type { SecurityEventKind, SecurityEventRow } from "@stockcontrol/contracts";
import type { ReactElement } from "react";

import { useApi, useResource } from "../../api/ApiContext";
import { usePhone } from "../../components/usePhone";
import {
  EmptyState,
  ErrorState,
  formatDateTime,
  LoadingRows,
  StatTile,
  StatTileGrid,
} from "../../components/DataStates";
import { listPanelSx } from "../../components/Rows";
import { useWindowDays, WindowPicker } from "./WindowPicker";
import { PageActions } from "../../layout/PageChrome";

const resultLabel: Readonly<
  Record<
    SecurityEventKind,
    { readonly label: string; readonly color: "success" | "error" | "info" }
  >
> = {
  SignInSucceeded: { label: "Signed in", color: "success" },
  SignInFailed: { label: "Wrong details", color: "error" },
  SignInLocked: { label: "Locked out", color: "error" },
  PasswordChanged: { label: "Password changed", color: "info" },
};

function Flags({ row }: { readonly row: SecurityEventRow }): ReactElement {
  return (
    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
      {row.newBrowser && <Chip size="small" color="warning" label="New browser" />}
      {row.newNetwork && (
        <Chip size="small" color="warning" variant="outlined" label="New network" />
      )}
      {row.unusualHour && <Chip size="small" color="warning" label="Unusual hour" />}
    </Stack>
  );
}

export function SecurityTab(): ReactElement {
  const api = useApi();
  const phone = usePhone();
  const days = useWindowDays(7);
  const overview = useResource((signal) => api.getSecurityOverview(days, signal));
  const data = overview.data;
  const loading = overview.status === "loading" && data === undefined;

  return (
    <Box>
      <PageActions>
        <WindowPicker value={days} />
      </PageActions>
      <Typography color="text.secondary" sx={{ mb: 2.5, maxWidth: 720 }}>
        A flag is a reason to ask someone, not proof of a problem.
      </Typography>
      {overview.status === "error" && overview.error !== undefined && (
        <ErrorState error={overview.error} onRetry={overview.reload} />
      )}
      <StatTileGrid>
        <StatTile
          label="Failed sign-ins"
          value={String(data?.failedSignIns ?? 0)}
          caption={`${data?.failedPeople ?? 0} known people, last ${days} days`}
          loading={loading}
        />
        <StatTile
          label="New browser or network"
          value={String(data?.newBrowserOrNetwork ?? 0)}
          caption="first time seen"
          loading={loading}
        />
        <StatTile
          label="Locked out"
          value={String(data?.lockedOut ?? 0)}
          caption="people, after too many tries"
          loading={loading}
        />
        <StatTile
          label="Role or account changes"
          value={String(data?.accountChanges ?? 0)}
          caption={`last ${days} days`}
          loading={loading}
        />
      </StatTileGrid>

      <Paper variant="outlined" sx={{ p: 2, mt: 2.5 }}>
        <Typography variant="h4" component="h2">
          Needs a look
        </Typography>
        {loading && <LoadingRows rows={3} />}
        {data !== undefined && data.needsLook.length === 0 && (
          <Typography color="text.secondary" sx={{ mt: 1 }}>
            Nothing stands out in the last {days} days.
          </Typography>
        )}
        {data?.needsLook.map((item) => (
          <Box
            key={`${item.kind}-${item.occurredAt}-${item.headline}`}
            sx={{ py: 1.25, borderTop: 1, borderColor: "divider", "&:first-of-type": { mt: 1 } }}
          >
            <Typography fontWeight={750}>{item.headline}</Typography>
            <Typography variant="body2" color="text.secondary">
              {formatDateTime(item.occurredAt)}. {item.detail}
            </Typography>
          </Box>
        ))}
      </Paper>

      <Box sx={{ mt: 2.5 }}>
        <Typography variant="h4" component="h2" sx={{ pb: 1 }}>
          Sign-in record
        </Typography>
        {data !== undefined && data.signIns.length === 0 && (
          <EmptyState title="No sign-ins yet" description="They appear here as people sign in." />
        )}
        {phone && data !== undefined && data.signIns.length > 0 && (
          <Box sx={{ ...listPanelSx, "& > div:first-of-type": { borderTop: 0 } }}>
            {data.signIns.map((row) => {
              const result = resultLabel[row.kind];
              return (
                <Box key={row.id} sx={{ px: 2, py: 1.25, borderTop: 1, borderColor: "divider" }}>
                  <Stack
                    direction="row"
                    spacing={1}
                    alignItems="center"
                    justifyContent="space-between"
                  >
                    <Typography fontWeight={750}>{row.personName ?? "Unknown name"}</Typography>
                    <Chip size="small" color={result.color} label={result.label} />
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {formatDateTime(row.occurredAt)}
                  </Typography>
                  <Typography variant="body2">
                    {row.deviceLabel}, {row.ipAddress}
                  </Typography>
                  <Flags row={row} />
                </Box>
              );
            })}
          </Box>
        )}
        {!phone && data !== undefined && data.signIns.length > 0 && (
          <TableContainer>
            <Table aria-label="Sign-in record" size="small">
              <TableHead>
                <TableRow>
                  <TableCell>When</TableCell>
                  <TableCell>Person</TableCell>
                  <TableCell>Result</TableCell>
                  <TableCell>Device</TableCell>
                  <TableCell>Network address</TableCell>
                  <TableCell>Flag</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.signIns.map((row) => {
                  const result = resultLabel[row.kind];
                  return (
                    <TableRow key={row.id} hover>
                      <TableCell sx={{ whiteSpace: "nowrap" }}>
                        {formatDateTime(row.occurredAt)}
                      </TableCell>
                      <TableCell>{row.personName ?? "Unknown name"}</TableCell>
                      <TableCell>
                        <Chip size="small" color={result.color} label={result.label} />
                      </TableCell>
                      <TableCell>{row.deviceLabel}</TableCell>
                      <TableCell>{row.ipAddress}</TableCell>
                      <TableCell>
                        <Flags row={row} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        <Typography variant="caption" color="text.secondary" component="p" sx={{ p: 2 }}>
          A name that matches nobody shows as "Unknown name", so guessing is visible without keeping
          what was typed. Kept for 90 days. The latest 100 are shown
          {data?.truncated === true ? ", and there were more than the page can count" : ""}.
        </Typography>
      </Box>
    </Box>
  );
}

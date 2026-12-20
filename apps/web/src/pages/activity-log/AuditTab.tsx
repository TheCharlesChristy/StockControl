import {
  Box,
  MenuItem,
  Pagination,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import type { ReactElement } from "react";
import { useSearchParams } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { usePhone } from "../../components/usePhone";
import {
  EmptyState,
  ErrorState,
  formatDateTime,
  LoadingRows,
  PageHeader,
} from "../../components/DataStates";
import { useWindowDays, WindowPicker } from "./WindowPicker";

const PAGE_SIZE = 50;

export function AuditTab(): ReactElement {
  const api = useApi();
  const phone = usePhone();
  const days = useWindowDays(30);
  const [params, setParams] = useSearchParams();
  const area = params.get("area") ?? "";
  const page = Math.max(1, Number(params.get("page") ?? "1") || 1);

  const setFilter = (key: string, value: string): void =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value.length === 0) next.delete(key);
        else next.set(key, value);
        if (key !== "page") next.delete("page");
        return next;
      },
      { replace: true },
    );

  const audit = useResource((signal) =>
    api.listAuditEvents(
      {
        days,
        ...(area.length > 0 ? { area } : {}),
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
      },
      signal,
    ),
  );

  return (
    <Box>
      <PageHeader
        eyebrow="Admin"
        title="Audit trail"
        description="Every change made in the app: who, what, when and from which device. Looking at a page is not recorded. Stock movements also stay in full on the Stock movements tab, which is the six-year record."
      />
      <Paper variant="outlined" sx={{ p: 2, mb: 2.5 }}>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
          <WindowPicker value={days} />
          <TextField
            select
            size="small"
            label="Area"
            value={area}
            onChange={(event) => setFilter("area", event.target.value)}
            sx={{ minWidth: 200 }}
          >
            <MenuItem value="">All areas</MenuItem>
            {(audit.data?.areas ?? []).map((candidate) => (
              <MenuItem key={candidate} value={candidate}>
                {candidate.replaceAll("-", " ")}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
      </Paper>
      {audit.status === "error" && audit.error !== undefined && (
        <ErrorState error={audit.error} onRetry={audit.reload} />
      )}
      {audit.status === "loading" && audit.data === undefined && <LoadingRows rows={8} />}
      {audit.data !== undefined && audit.data.rows.length === 0 && (
        <EmptyState
          title="No changes recorded"
          description="Changes appear here as people make them."
        />
      )}
      {phone && audit.data !== undefined && audit.data.rows.length > 0 && (
        <Paper variant="outlined">
          {audit.data.rows.map((row) => (
            <Box key={row.id} sx={{ px: 2, py: 1.25, borderBottom: 1, borderColor: "divider" }}>
              <Typography fontWeight={750}>{row.summary}</Typography>
              <Typography variant="body2" color="text.secondary">
                {row.actorName}, {formatDateTime(row.occurredAt)}, {row.deviceLabel}
              </Typography>
            </Box>
          ))}
        </Paper>
      )}
      {!phone && audit.data !== undefined && audit.data.rows.length > 0 && (
        <Paper variant="outlined">
          <TableContainer>
            <Table aria-label="Audit trail" size="small">
              <TableHead>
                <TableRow>
                  <TableCell>When</TableCell>
                  <TableCell>Who</TableCell>
                  <TableCell>What they did</TableCell>
                  <TableCell>Device</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {audit.data.rows.map((row) => (
                  <TableRow key={row.id} hover>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>
                      {formatDateTime(row.occurredAt)}
                    </TableCell>
                    <TableCell>{row.actorName}</TableCell>
                    <TableCell>{row.summary}</TableCell>
                    <TableCell>{row.deviceLabel}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}
      {audit.data !== undefined && audit.data.total > PAGE_SIZE && (
        <Stack alignItems="center" sx={{ py: 2 }}>
          <Pagination
            page={page}
            count={Math.ceil(audit.data.total / PAGE_SIZE)}
            onChange={(_event, next) => setFilter("page", String(next))}
            color="primary"
          />
        </Stack>
      )}
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
        Kept for 12 months. Customer names and typed notes are not copied into this record.
      </Typography>
    </Box>
  );
}

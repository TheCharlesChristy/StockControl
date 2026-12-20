import ChevronRightRounded from "@mui/icons-material/ChevronRightRounded";
import { Box, Paper, Stack, Typography } from "@mui/material";
import { useCallback, type ReactElement } from "react";
import { Link as RouterLink } from "react-router-dom";

import { useApi, useResource } from "../../api/ApiContext";
import { ErrorState, LoadingRows, PageHeader } from "../../components/DataStates";

/**
 * The reports the office asks for most. Each opens a table that can be
 * downloaded as a complete CSV or printed, which the pages' own exports,
 * limited to what is loaded on screen, cannot do.
 */
export function ReportsPage(): ReactElement {
  const api = useApi();
  const load = useCallback((signal: AbortSignal) => api.listReports(signal), [api]);
  const reports = useResource(load, { rememberAs: "reports" });

  return (
    <Box>
      <PageHeader
        eyebrow="Reports"
        title="Reports"
        description="Complete, filtered tables you can download as CSV or print. Each one is read-only: opening a report changes nothing."
      />
      {reports.status === "loading" && reports.data === undefined && (
        <LoadingRows rows={4} label="Loading reports" />
      )}
      {reports.status === "error" && reports.error !== undefined && (
        <ErrorState error={reports.error} onRetry={reports.reload} />
      )}
      {reports.data !== undefined && (
        <Box
          component="ul"
          aria-label="Reports"
          sx={{
            m: 0,
            p: 0,
            listStyle: "none",
            display: "grid",
            gap: 2,
            gridTemplateColumns: { xs: "1fr", md: "repeat(2, 1fr)", lg: "repeat(3, 1fr)" },
          }}
        >
          {reports.data.map((report) => (
            <Box component="li" key={report.id}>
              <Paper
                variant="outlined"
                component={RouterLink}
                to={`/reports/${report.id}`}
                sx={{
                  display: "block",
                  p: 2.5,
                  height: "100%",
                  color: "inherit",
                  textDecoration: "none",
                  "&:hover": { borderColor: "primary.main" },
                }}
              >
                <Stack direction="row" alignItems="center" spacing={1}>
                  <Typography variant="h3" component="h2" sx={{ flex: 1 }}>
                    {report.title}
                  </Typography>
                  <ChevronRightRounded color="action" />
                </Stack>
                <Typography color="text.secondary" sx={{ mt: 0.5 }}>
                  {report.description}
                </Typography>
              </Paper>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}

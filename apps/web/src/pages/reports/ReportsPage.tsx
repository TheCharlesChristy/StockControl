import ChevronRightRounded from "@mui/icons-material/ChevronRightRounded";
import { Box, Typography } from "@mui/material";
import { useCallback, type ReactElement } from "react";

import { useApi, useResource } from "../../api/ApiContext";
import { ErrorState, LoadingRows } from "../../components/DataStates";
import { ListRow, RowList } from "../../components/Rows";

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
      {reports.status === "loading" && reports.data === undefined && (
        <LoadingRows rows={4} label="Loading reports" />
      )}
      {reports.status === "error" && reports.error !== undefined && (
        <ErrorState error={reports.error} onRetry={reports.reload} />
      )}
      {reports.data !== undefined && (
        <Box sx={{ maxWidth: 760 }}>
          <RowList label="Reports">
            {reports.data.map((report) => (
              <ListRow
                key={report.id}
                to={`/reports/${report.id}`}
                title={report.title}
                end={<ChevronRightRounded color="action" />}
              >
                <Typography component="span" color="text.secondary">
                  {report.description}
                </Typography>
              </ListRow>
            ))}
          </RowList>
        </Box>
      )}
    </Box>
  );
}

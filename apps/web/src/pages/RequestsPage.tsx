import { Box, Paper, Stack, ToggleButton, ToggleButtonGroup } from "@mui/material";
import { useSearchParams } from "react-router-dom";
import type { StockRequestStatus } from "@stockcontrol/contracts";
import { useCallback, useState, type ReactElement } from "react";

import { useApi, useResource } from "../api/ApiContext";
import { EmptyState, ErrorState, LoadingRows, PageHeader } from "../components/DataStates";
import { Board, BoardColumn } from "../components/Board";
import { StockRequestList } from "../components/StockRequestList";
import { ViewToggle, viewFrom } from "../components/ViewToggle";

type StatusFilter = StockRequestStatus | "All";

/*
 * "Withdrawn" is left out of the buttons because nobody goes looking for it;
 * it is still there under All.
 */
const STATUS_FILTERS = ["Pending", "Approved", "Rejected", "All"] as const;

const statusLabels: Readonly<Record<(typeof STATUS_FILTERS)[number], string>> = {
  Pending: "Waiting",
  Approved: "Approved",
  Rejected: "Rejected",
  All: "All",
};

/**
 * The review queue. Pending sits first because a request waiting on a decision
 * is the only kind anybody has to act on.
 */
export function RequestsPage(): ReactElement {
  const api = useApi();
  const [status, setStatus] = useState<StatusFilter>("Pending");
  const [params, setParams] = useSearchParams();
  const view = viewFrom(params);
  /* The board has a column for each answer, so it needs them all. */
  const asked = view === "board" ? "All" : status;

  const load = useCallback(
    (signal: AbortSignal) =>
      api.listStockRequests(
        { ...(asked === "All" ? {} : { status: asked }), limit: 100, offset: 0 },
        signal,
      ),
    [api, asked],
  );
  const requests = useResource(load, { rememberAs: `requests:${asked}` });
  const data = requests.data;

  return (
    <Box>
      <PageHeader
        eyebrow="Stock requests"
        title="Stock requests from the team"
        description="Approve what you can provide, or say why not."
      />

      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={2}
        sx={{ mb: 2.5, alignItems: { sm: "center" } }}
      >
        {view === "list" && (
          <ToggleButtonGroup
            exclusive
            size="small"
            aria-label="Show requests that are"
            data-help-target="requests-status"
            value={status}
            onChange={(_event, next: StatusFilter | null) => {
              if (next !== null) setStatus(next);
            }}
          >
            {STATUS_FILTERS.map((option) => (
              <ToggleButton key={option} value={option}>
                {statusLabels[option]}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        )}
        <ViewToggle
          value={view}
          label="How to show requests"
          onChange={(next) => setParams(next === "list" ? {} : { view: next }, { replace: true })}
        />
      </Stack>

      {requests.status === "error" && requests.error !== undefined && (
        <ErrorState error={requests.error} onRetry={requests.reload} />
      )}

      {requests.status === "loading" && data === undefined && <LoadingRows rows={5} />}

      {data !== undefined && data.rows.length === 0 && (
        <EmptyState
          title={status === "Pending" ? "Nothing is waiting" : "No requests match that filter"}
          description="Engineers raise requests from an item's page. They appear here as soon as they do."
        />
      )}

      {data !== undefined && view === "board" && data.rows.length > 0 && (
        <Board columns={3}>
          {(["Pending", "Approved", "Rejected"] as const).map((column) => {
            const inColumn = data.rows.filter((request) => request.status === column);

            return (
              <BoardColumn
                key={column}
                title={statusLabels[column]}
                count={inColumn.length}
                empty={column === "Pending" ? "Nothing is waiting." : "None."}
              >
                <StockRequestList
                  requests={inColumn}
                  canReview
                  stacked
                  onChanged={requests.reload}
                />
              </BoardColumn>
            );
          })}
        </Board>
      )}

      {data !== undefined && view === "list" && (
        <Paper
          variant={data.rows.length > 0 ? "outlined" : "elevation"}
          elevation={0}
          data-help-target="requests-list"
        >
          <Stack>
            <StockRequestList requests={data.rows} canReview onChanged={requests.reload} />
          </Stack>
        </Paper>
      )}
    </Box>
  );
}

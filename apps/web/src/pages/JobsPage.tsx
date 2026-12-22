import AddRounded from "@mui/icons-material/AddRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import type { JobStatus, JobSummaryView } from "@stockcontrol/contracts";
import { useCallback, useDeferredValue, useState, type FormEvent, type ReactElement } from "react";
import { Link as RouterLink, useNavigate, useSearchParams } from "react-router-dom";

import { ApiError } from "../api/ApiClient";
import { useApi, useResource } from "../api/ApiContext";
import { useAuth } from "../auth/AuthContext";
import { useCapability } from "../auth/useCapability";
import { EmptyState, ErrorState, formatDate, LoadingRows } from "../components/DataStates";
import { Board, BoardColumn } from "../components/Board";
import { ListRow, RowFigure, RowList } from "../components/Rows";
import { usePhone } from "../components/usePhone";
import { ViewToggle, viewFrom } from "../components/ViewToggle";
import { PageActions, PageSearch } from "../layout/PageChrome";

/** "SignOff" is Open jobs an engineer has finished and the office has yet to sign off. */
type Filter = JobStatus | "All" | "SignOff";

/** More than this in one column is a list's job, and a board that long is not one anyone can scan. */
const BOARD_COLUMN_LIMIT = 25;

/** Mounted only while open, so its fields need no resetting. */
function CreateJobDialog({ onClose }: { readonly onClose: () => void }): ReactElement {
  const api = useApi();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [customer, setCustomer] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiError | undefined>(undefined);

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setSubmitting(true);
    setError(undefined);

    void api
      .createJob({ name, customer })
      .then((job) => {
        onClose();
        void navigate(`/jobs/${job.id}`);
      })
      .catch((caught: unknown) => {
        setError(
          caught instanceof ApiError
            ? caught
            : new ApiError(0, "network.unreachable", "Could not reach StockControl."),
        );
      })
      .finally(() => {
        setSubmitting(false);
      });
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>New job</DialogTitle>
      <form onSubmit={handleSubmit} noValidate>
        <DialogContent dividers>
          <Stack spacing={2.5}>
            {error !== undefined && !error.hasFieldErrors && (
              <Alert severity={error.isPermissionDenied ? "warning" : "error"} role="alert">
                {error.message}
              </Alert>
            )}
            <TextField
              required
              autoFocus
              label="Job name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={submitting}
              error={error?.fieldError("name") !== undefined}
              helperText={error?.fieldError("name")}
            />
            <TextField
              required
              label="Customer"
              value={customer}
              onChange={(event) => setCustomer(event.target.value)}
              disabled={submitting}
              error={error?.fieldError("customer") !== undefined}
              helperText={
                error?.fieldError("customer") ??
                "A job number and its job-site location are created automatically."
              }
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={submitting}>
            {submitting ? "Creating…" : "Create job"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

export function JobsPage(): ReactElement {
  const phone = usePhone();
  const navigate = useNavigate();
  const api = useApi();
  const { user } = useAuth();
  const canManageJobs = useCapability("manageJobs");
  const [params, setParams] = useSearchParams();
  const view = viewFrom(params);
  const [filter, setFilter] = useState<Filter>(
    params.get("filter") === "signoff" ? "SignOff" : "Open",
  );
  const [search, setSearch] = useState("");
  /* An Engineer opens this page to find their own work, so start there. */
  const [mineOnly, setMineOnly] = useState(user?.role === "Engineer");
  const [creating, setCreating] = useState(false);
  const engineer = user?.role === "Engineer";
  const shown = engineer && mineOnly && filter === "Open" ? "Mine" : filter;
  const deferredSearch = useDeferredValue(search);
  const assignedTo = mineOnly ? user?.id : undefined;

  const load = useCallback(
    (signal: AbortSignal) =>
      api.listJobs(
        {
          /* The board has a column for every status, so it asks for all of them. */
          ...(filter === "All" || view === "board"
            ? {}
            : { status: filter === "SignOff" ? "Open" : filter }),
          search: deferredSearch,
          ...(assignedTo === undefined ? {} : { assignedTo }),
        },
        signal,
      ),
    [api, filter, view, deferredSearch, assignedTo],
  );
  const jobs = useResource(load, {
    rememberAs: `jobs:${view === "board" ? "board" : filter}:${deferredSearch}:${assignedTo ?? "all"}`,
  });
  const loaded = jobs.data?.jobs ?? [];
  const rows = filter === "SignOff" ? loaded.filter((job) => job.finishedAt !== null) : loaded;

  return (
    <Box>
      <PageActions>
        {canManageJobs ? (
          <Button
            variant="contained"
            data-help-target="jobs-new"
            startIcon={<AddRounded />}
            onClick={() => setCreating(true)}
          >
            New job
          </Button>
        ) : undefined}
      </PageActions>

      <Box
        data-help-target="jobs-filters"
        sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1.25, mb: 2 }}
      >
        <PageSearch
          label="Search jobs"
          placeholder="Job, customer or number"
          value={search}
          onChange={setSearch}
        />
        {view === "list" ? (
          <ToggleButtonGroup
            exclusive
            size="small"
            value={shown}
            onChange={(_, next: Filter | "Mine" | null) => {
              if (next === null) return;
              setFilter(next === "Mine" ? "Open" : next);
              if (engineer) setMineOnly(next === "Mine");
            }}
            aria-label="Which jobs to show"
          >
            {engineer
              ? [
                  <ToggleButton key="mine" value="Mine">
                    Mine
                  </ToggleButton>,
                  <ToggleButton key="open" value="Open">
                    All open
                  </ToggleButton>,
                  <ToggleButton key="closed" value="Closed">
                    Closed
                  </ToggleButton>,
                ]
              : [
                  <ToggleButton key="open" value="Open">
                    Open
                  </ToggleButton>,
                  <ToggleButton key="check" value="SignOff">
                    To check
                  </ToggleButton>,
                  <ToggleButton key="closed" value="Closed">
                    Closed
                  </ToggleButton>,
                  <ToggleButton key="all" value="All">
                    All
                  </ToggleButton>,
                ]}
          </ToggleButtonGroup>
        ) : (
          engineer && (
            <ToggleButtonGroup
              exclusive
              size="small"
              value={mineOnly ? "Mine" : "All"}
              onChange={(_, next: "Mine" | "All" | null) => {
                if (next !== null) setMineOnly(next === "Mine");
              }}
              aria-label="Whose jobs to show"
            >
              <ToggleButton value="Mine">Mine</ToggleButton>
              <ToggleButton value="All">All jobs</ToggleButton>
            </ToggleButtonGroup>
          )
        )}
        {!engineer && !phone && (
          <Button aria-pressed={mineOnly} onClick={() => setMineOnly((only) => !only)}>
            {mineOnly ? "Show everyone's jobs" : "Show only mine"}
          </Button>
        )}
        <Box sx={{ ml: "auto" }}>
          <ViewToggle
            value={view}
            label="How to show jobs"
            onChange={(next) => setParams(next === "list" ? {} : { view: next }, { replace: true })}
          />
        </Box>
      </Box>

      {jobs.status === "error" && jobs.error !== undefined && (
        <ErrorState error={jobs.error} onRetry={jobs.reload} />
      )}

      {jobs.status === "loading" && jobs.data === undefined && <LoadingRows rows={5} />}

      {jobs.data !== undefined && (view === "board" ? loaded : rows).length === 0 && (
        <EmptyState
          title={
            search.length > 0
              ? "No jobs matched that search"
              : mineOnly
                ? "You are not on any jobs"
                : filter === "Closed"
                  ? "No closed jobs"
                  : "No jobs yet"
          }
          description={
            mineOnly
              ? "Look under “All open” for everyone else's, or ask the office to put you on one."
              : canManageJobs
                ? "Create a job, then set aside the stock it needs."
                : "An Office user creates jobs. Ask them to set one up."
          }
        />
      )}

      {view === "board" && loaded.length > 0 && <JobsBoard jobs={loaded} />}

      {view === "list" && rows.length > 0 && (
        <Box data-help-target="jobs-results">
          {phone ? (
            <RowList label="Jobs">
              {rows.map((job) => (
                <ListRow
                  key={job.id}
                  to={`/jobs/${job.id}`}
                  title={job.name}
                  end={
                    job.finishedAt === null && job.openReservationCount > 0 ? (
                      <RowFigure value={String(job.openReservationCount)} label="to take" />
                    ) : undefined
                  }
                >
                  <Typography component="span" variant="body2" color="text.secondary">
                    {job.customer}
                  </Typography>
                  <Typography component="span" variant="body2" color="text.secondary">
                    {[
                      job.number,
                      /* Whose job it is only matters where it could be somebody else's. */
                      ...(mineOnly ? [] : job.assignees.map((person) => person.displayName)),
                    ].join(", ")}
                  </Typography>
                  <JobState job={job} canCheck={canManageJobs} />
                </ListRow>
              ))}
            </RowList>
          ) : (
            <TableContainer>
              <Table aria-label="Jobs">
                <TableHead>
                  <TableRow>
                    <TableCell>Job</TableCell>
                    <TableCell>Customer</TableCell>
                    <TableCell>Who is on it</TableCell>
                    <TableCell>Started</TableCell>
                    <TableCell align="right">To take</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((job) => (
                    <TableRow
                      key={job.id}
                      hover
                      onClick={(event) => {
                        /* The name is a real link, so a click on it must not be followed twice. */
                        if ((event.target as HTMLElement).closest("a") === null) {
                          void navigate(`/jobs/${job.id}`);
                        }
                      }}
                      sx={{ cursor: "pointer" }}
                    >
                      <TableCell>
                        <Link
                          component={RouterLink}
                          to={`/jobs/${job.id}`}
                          underline="hover"
                          sx={{ fontWeight: 700 }}
                        >
                          {job.name}
                        </Link>
                        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                          <Typography variant="body2" color="text.secondary">
                            {job.number}
                          </Typography>
                          <JobState job={job} canCheck={canManageJobs} />
                        </Box>
                      </TableCell>
                      <TableCell>{job.customer}</TableCell>
                      <TableCell>
                        {job.assignees.length === 0
                          ? "Nobody yet"
                          : job.assignees.map((person) => person.displayName).join(", ")}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: "nowrap" }}>
                        {formatDate(job.createdAt)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>
                        {job.finishedAt === null && job.openReservationCount > 0
                          ? job.openReservationCount
                          : "–"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Box>
      )}

      {creating && (
        <CreateJobDialog
          onClose={() => {
            setCreating(false);
            jobs.reload();
          }}
        />
      )}
    </Box>
  );
}

/** Said only when it is not simply open, because the filter above already says that. */
function JobState({
  job,
  canCheck,
}: {
  readonly job: JobSummaryView;
  readonly canCheck: boolean;
}): ReactElement | null {
  if (job.status === "Closed") {
    return <Chip component="span" size="small" label="Closed" sx={{ alignSelf: "flex-start" }} />;
  }
  if (job.finishedAt === null) return null;

  return (
    <Chip
      component="span"
      size="small"
      color={canCheck ? "warning" : "default"}
      label={canCheck ? "Waiting to be checked" : "Office is checking"}
      sx={{ alignSelf: "flex-start" }}
    />
  );
}

function JobsBoard({ jobs }: { readonly jobs: readonly JobSummaryView[] }): ReactElement {
  const open = jobs.filter((job) => job.status === "Open" && job.finishedAt === null);
  const toCheck = jobs.filter((job) => job.status === "Open" && job.finishedAt !== null);
  const closed = jobs.filter((job) => job.status === "Closed");

  return (
    <Box data-help-target="jobs-results">
      <Board columns={3}>
        <JobsColumn title="Open" jobs={open} empty="No open jobs." />
        <JobsColumn
          title="To check"
          jobs={toCheck}
          empty="No finished job is waiting to be checked."
        />
        <JobsColumn title="Closed" jobs={closed} empty="No closed jobs." />
      </Board>
    </Box>
  );
}

function JobsColumn({
  title,
  jobs,
  empty,
}: {
  readonly title: string;
  readonly jobs: readonly JobSummaryView[];
  readonly empty: string;
}): ReactElement {
  return (
    <BoardColumn title={title} count={jobs.length} empty={empty}>
      {jobs.slice(0, BOARD_COLUMN_LIMIT).map((job) => (
        <Paper
          key={job.id}
          variant="outlined"
          component={RouterLink}
          to={`/jobs/${job.id}`}
          sx={{ display: "block", p: 2, color: "text.primary", textDecoration: "none" }}
        >
          <Typography
            sx={{ fontSize: "1.0625rem", fontWeight: 700, lineHeight: 1.3, color: "primary.main" }}
          >
            {job.name}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {job.customer}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {[job.number, ...job.assignees.map((person) => person.displayName)].join(", ")}
          </Typography>
          {job.finishedAt === null && job.openReservationCount > 0 && (
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              <strong>{job.openReservationCount}</strong> to take
            </Typography>
          )}
        </Paper>
      ))}
      {jobs.length > BOARD_COLUMN_LIMIT && (
        <Typography variant="body2" color="text.secondary">
          Showing {BOARD_COLUMN_LIMIT} of {jobs.length}. Search to narrow it down, or use the list.
        </Typography>
      )}
    </BoardColumn>
  );
}

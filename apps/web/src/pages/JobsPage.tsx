import AddRounded from "@mui/icons-material/AddRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  InputAdornment,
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
import { PhoneList, PhoneListItem } from "../components/PhoneList";
import { usePhone } from "../components/usePhone";
import { ViewToggle, viewFrom } from "../components/ViewToggle";
import { PageActions } from "../layout/PageChrome";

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
        sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1.5, mb: 2 }}
      >
        <TextField
          label="Search jobs"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Number, name or customer"
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchRounded fontSize="small" />
                </InputAdornment>
              ),
            },
          }}
          sx={{
            flex: { xs: "1 1 100%", md: "1 1 280px" },
            "& .MuiInputBase-root": { height: 50 },
          }}
        />

        {view === "list" && (
          <ToggleButtonGroup
            exclusive
            size="small"
            value={filter}
            onChange={(_, next: Filter | null) => {
              if (next !== null) setFilter(next);
            }}
            aria-label="Filter jobs by status"
          >
            <ToggleButton value="Open">Open</ToggleButton>
            {user?.role !== "Engineer" && <ToggleButton value="SignOff">To check</ToggleButton>}
            <ToggleButton value="Closed">Closed</ToggleButton>
            <ToggleButton value="All">All</ToggleButton>
          </ToggleButtonGroup>
        )}

        <ToggleButton
          value="mine"
          size="small"
          selected={mineOnly}
          onChange={() => setMineOnly((only) => !only)}
          aria-label="Show only jobs assigned to me"
          sx={{ minHeight: 50, bgcolor: "#FFFFFF" }}
        >
          Assigned to me
        </ToggleButton>

        <ViewToggle
          value={view}
          label="How to show jobs"
          onChange={(next) => setParams(next === "list" ? {} : { view: next }, { replace: true })}
        />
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
              ? "Turn off “Assigned to me” to see every job, or ask the office to put you on one."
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
            <PhoneList label="Jobs">
              {rows.map((job) => (
                <PhoneListItem key={job.id}>
                  <Link
                    component={RouterLink}
                    to={`/jobs/${job.id}`}
                    underline="none"
                    color="inherit"
                    sx={{ display: "block", px: 2, py: 1.5 }}
                  >
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                      <Typography sx={{ fontWeight: 700, color: "primary.main" }}>
                        {job.number}
                      </Typography>
                      <JobStatusChip job={job} />
                    </Box>
                    <Typography sx={{ fontSize: "1.0625rem", fontWeight: 700, mt: 0.5 }}>
                      {job.name}
                    </Typography>
                    <JobFacts job={job} />
                  </Link>
                </PhoneListItem>
              ))}
            </PhoneList>
          ) : (
            <TableContainer>
              <Table aria-label="Jobs">
                <TableHead>
                  <TableRow>
                    <TableCell>Number</TableCell>
                    <TableCell>Name</TableCell>
                    <TableCell>Customer</TableCell>
                    <TableCell sx={{ display: { xs: "none", md: "table-cell" } }}>
                      Assigned to
                    </TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell align="right">To take</TableCell>
                    <TableCell>Started</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((job) => (
                    <TableRow
                      key={job.id}
                      hover
                      onClick={(event) => {
                        /* The links are real ones, so a click on one must not be followed twice. */
                        if ((event.target as HTMLElement).closest("a") === null) {
                          void navigate(`/jobs/${job.id}`);
                        }
                      }}
                      sx={{ cursor: "pointer" }}
                    >
                      <TableCell sx={{ whiteSpace: "nowrap" }}>
                        <Link
                          component={RouterLink}
                          to={`/jobs/${job.id}`}
                          underline="hover"
                          sx={{ fontWeight: 700 }}
                        >
                          {job.number}
                        </Link>
                      </TableCell>
                      <TableCell sx={{ fontWeight: 700 }}>{job.name}</TableCell>
                      <TableCell>{job.customer}</TableCell>
                      <TableCell sx={{ display: { xs: "none", md: "table-cell" } }}>
                        {job.assignees.length === 0
                          ? "Nobody yet"
                          : job.assignees.map((person) => person.displayName).join(", ")}
                      </TableCell>
                      <TableCell>
                        <JobStatusChip job={job} />
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>
                        {job.openReservationCount}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: "nowrap" }}>
                        {formatDate(job.createdAt)}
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

/** Where the job has got to. A finished one says so, because it is waiting on the office. */
function JobStatusChip({ job }: { readonly job: JobSummaryView }): ReactElement {
  const [label, colour] =
    job.status === "Closed"
      ? (["Closed", "default"] as const)
      : job.finishedAt === null
        ? (["Open", "primary"] as const)
        : (["To check", "warning"] as const);

  return (
    <Chip label={label} size="small" color={colour} variant="outlined" sx={{ minWidth: 76 }} />
  );
}

/** Whose job it is and how far along, in the two lines under a card's name. */
function JobFacts({ job }: { readonly job: JobSummaryView }): ReactElement {
  return (
    <>
      <Typography variant="body2" color="text.secondary">
        {[
          job.customer,
          ...(job.assignees.length === 0
            ? []
            : [job.assignees.map((person) => person.displayName).join(", ")]),
        ].join(" · ")}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        <Box component="strong" sx={{ color: "text.primary" }}>
          {job.openReservationCount}
        </Box>{" "}
        to take · Started {formatDate(job.createdAt)}
      </Typography>
    </>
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
          <Typography sx={{ fontWeight: 700, color: "primary.main" }}>{job.number}</Typography>
          <Typography sx={{ fontSize: "1.0625rem", fontWeight: 700, lineHeight: 1.3 }}>
            {job.name}
          </Typography>
          <JobFacts job={job} />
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

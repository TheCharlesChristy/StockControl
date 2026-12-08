import { Box, Button, CircularProgress, Stack, TextField, Typography } from "@mui/material";
import type { JobSummaryView } from "@stockcontrol/contracts";
import { useState, type ReactElement } from "react";

import { useAuth } from "../../auth/AuthContext";
import { JOB_PICKER_PAGE, useJobSearch } from "../../hooks/use-job-search";

/**
 * Search for any open job from the scan sheet. The engineer's own jobs and the
 * last one used already have buttons, so this is for "somebody else's job" and
 * stays short however many are open: the server returns a handful, the
 * person's own first, and typing narrows it.
 */
export function JobFinder({
  onPick,
  onCancel,
}: {
  readonly onPick: (job: JobSummaryView) => void;
  readonly onCancel: () => void;
}): ReactElement {
  const { user } = useAuth();
  const [text, setText] = useState("");
  const search = useJobSearch(text);

  return (
    <Stack spacing={1} sx={{ mt: 2 }}>
      <TextField
        autoFocus
        size="small"
        label="Find a job"
        placeholder="Job number, address or customer"
        value={text}
        onChange={(event) => setText(event.target.value)}
        slotProps={{ htmlInput: { autoComplete: "off", enterKeyHint: "search" } }}
      />
      {search.error !== undefined ? (
        <Typography variant="body2" color="error" role="alert">
          Jobs could not be loaded. Try again, or take it with no job.
        </Typography>
      ) : search.loading && search.jobs.length === 0 ? (
        <Stack direction="row" spacing={1} alignItems="center">
          <CircularProgress size={16} />
          <Typography variant="body2">Finding jobs…</Typography>
        </Stack>
      ) : search.jobs.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {search.searchedFor.length === 0
            ? "There are no open jobs."
            : `No open job matches “${search.searchedFor}”. Check the number, or take it with no job.`}
        </Typography>
      ) : (
        <Box
          component="ul"
          aria-label="Matching jobs"
          aria-busy={search.loading}
          sx={{ listStyle: "none", m: 0, p: 0, opacity: search.loading ? 0.6 : 1 }}
        >
          {search.jobs.map((job) => (
            <Box component="li" key={job.id} sx={{ borderBottom: 1, borderColor: "divider" }}>
              <Button
                fullWidth
                onClick={() => onPick(job)}
                sx={{
                  justifyContent: "space-between",
                  textAlign: "left",
                  textTransform: "none",
                  minHeight: 52,
                  color: "text.primary",
                }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {job.name}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {job.number} · {job.customer}
                  </Typography>
                </Box>
                {job.assignees.some((assignee) => assignee.userId === user?.id) && (
                  <Typography variant="caption" color="primary" sx={{ ml: 1, flexShrink: 0 }}>
                    Yours
                  </Typography>
                )}
              </Button>
            </Box>
          ))}
        </Box>
      )}
      {search.hasMore && (
        <Typography variant="caption" color="text.secondary">
          Showing the first {JOB_PICKER_PAGE}. Keep typing to narrow it down.
        </Typography>
      )}
      <Button size="small" onClick={onCancel} sx={{ alignSelf: "flex-start" }}>
        Close search
      </Button>
    </Stack>
  );
}

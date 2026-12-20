import { Autocomplete, Box, Chip, TextField, Typography } from "@mui/material";
import type { JobSummaryView } from "@stockcontrol/contracts";
import { useState, type ReactElement } from "react";

import { useAuth } from "../auth/AuthContext";
import { JOB_PICKER_PAGE, useJobSearch } from "../hooks/use-job-search";

export interface JobSearchFieldProps {
  readonly label: string;
  readonly value: JobSummaryView | null;
  readonly onChange: (job: JobSummaryView | null) => void;
  readonly placeholder?: string;
  readonly helperText?: string | undefined;
  readonly error?: boolean;
  readonly required?: boolean;
  readonly autoFocus?: boolean;
  readonly disabled?: boolean;
}

export const jobLabel = (job: JobSummaryView): string => `${job.number} — ${job.name}`;

/**
 * Choose an open job by typing part of its number, its address or its
 * customer. Used wherever a job is picked inside a dialog, so a firm with a
 * hundred open jobs gets the same short, searchable list everywhere instead of
 * a drop-down of all of them.
 */
export function JobSearchField({
  label,
  value,
  onChange,
  placeholder,
  helperText,
  error = false,
  required = false,
  autoFocus = false,
  disabled = false,
}: JobSearchFieldProps): ReactElement {
  const { user } = useAuth();
  const [text, setText] = useState("");
  const search = useJobSearch(text);
  const guidance =
    search.hasMore && search.error === undefined
      ? `Showing the first ${JOB_PICKER_PAGE}. Keep typing to narrow it down.`
      : undefined;

  return (
    <Autocomplete
      options={search.jobs}
      value={value}
      onChange={(_, next) => onChange(next)}
      /* The server has already filtered; filtering again here would hide a match on the customer. */
      filterOptions={(options) => options}
      /* Only typing searches: choosing an option rewrites the box to its label, which must not start another search. */
      onInputChange={(_, next, reason) => {
        if (reason === "input") setText(next);
        if (reason === "clear") setText("");
      }}
      getOptionLabel={jobLabel}
      isOptionEqualToValue={(option, selected) => option.id === selected.id}
      loading={search.loading}
      loadingText="Finding jobs…"
      noOptionsText={
        search.error === undefined
          ? search.searchedFor.length === 0
            ? "No open jobs yet."
            : `No open job matches “${search.searchedFor}”. Check the number or the customer.`
          : "Jobs could not be loaded. Try again."
      }
      disabled={disabled}
      renderOption={(props, job) => {
        const { key, ...rest } = props;
        const yours = job.assignees.some((assignee) => assignee.userId === user?.id);

        return (
          <Box component="li" key={key} {...rest} sx={{ minHeight: 48, gap: 1 }}>
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {job.name}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {job.number} · {job.customer}
              </Typography>
            </Box>
            {yours && <Chip size="small" label="Yours" />}
          </Box>
        );
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          required={required}
          autoFocus={autoFocus}
          error={error}
          helperText={helperText ?? guidance}
          {...(placeholder === undefined ? {} : { placeholder })}
        />
      )}
    />
  );
}

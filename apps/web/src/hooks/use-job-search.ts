import type { JobSummaryView } from "@stockcontrol/contracts";
import { useCallback } from "react";

import type { ApiError } from "../api/ApiClient";
import { useApi, useResource } from "../api/ApiContext";
import { useDebouncedValue } from "./use-debounced-value";

/** How many jobs a picker shows. A phone screen cannot use more, and nobody scrolls a hundred. */
export const JOB_PICKER_PAGE = 8;

export interface JobSearch {
  readonly jobs: readonly JobSummaryView[];
  /** True when more jobs match than are shown, which is the cue to type more. */
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly error: ApiError | undefined;
  /** The text the list was last fetched for, for saying "nothing matches 'xyz'". */
  readonly searchedFor: string;
}

/**
 * Open jobs matching what has been typed, the person's own first. The server
 * does the filtering and the cut, so the cost of a long list is the same at
 * 20 jobs as at 2,000. One extra row is asked for only to learn whether there
 * is more.
 */
export function useJobSearch(text: string, enabled = true): JobSearch {
  const api = useApi();
  const searchedFor = useDebouncedValue(text.trim(), 250);
  const load = useCallback(
    async (signal: AbortSignal) =>
      enabled
        ? api.listJobs(
            { status: "Open", search: searchedFor, limit: JOB_PICKER_PAGE + 1, mineFirst: "true" },
            signal,
          )
        : undefined,
    [api, enabled, searchedFor],
  );
  const resource = useResource(load);
  const all = resource.data?.jobs ?? [];

  return {
    jobs: all.slice(0, JOB_PICKER_PAGE),
    hasMore: all.length > JOB_PICKER_PAGE,
    loading: enabled && (resource.status === "loading" || searchedFor !== text.trim()),
    error: resource.status === "error" ? resource.error : undefined,
    searchedFor,
  };
}

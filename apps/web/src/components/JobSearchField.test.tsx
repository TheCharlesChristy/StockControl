import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JobSummaryView } from "@stockcontrol/contracts";
import { useState, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import type { ApiClient } from "../api/ApiClient";
import { ApiProvider } from "../api/ApiContext";
import { AuthProvider } from "../auth/AuthContext";
import { createStubAuthClient } from "../test/auth";
import { createFakeApiClient, testJob } from "../test/fake-api";
import { JobSearchField } from "./JobSearchField";

const yours: JobSummaryView = {
  ...testJob,
  assignees: [{ userId: "user-engineer", displayName: "Sam Field", role: "Engineer" }],
};
const other: JobSummaryView = {
  ...testJob,
  id: "job-9",
  number: "J-1009",
  name: "Hill St bathroom",
  customer: "Mr Lee",
  assignees: [],
};

function Harness({
  onChange,
}: {
  readonly onChange: (job: JobSummaryView | null) => void;
}): ReactElement {
  const [value, setValue] = useState<JobSummaryView | null>(null);

  return (
    <JobSearchField
      label="Job"
      value={value}
      onChange={(job) => {
        setValue(job);
        onChange(job);
      }}
    />
  );
}

function renderField(api: ApiClient, onChange = vi.fn()): void {
  render(
    <ApiProvider client={api}>
      <AuthProvider client={createStubAuthClient({ role: "Engineer" })}>
        <Harness onChange={onChange} />
      </AuthProvider>
    </ApiProvider>,
  );
}

describe("choosing a job by typing", () => {
  it("shows the person's own jobs marked, finds others by customer, and picks one", async () => {
    const api = createFakeApiClient();
    const asked = vi
      .spyOn(api, "listJobs")
      .mockImplementation((query = {}) =>
        Promise.resolve({ jobs: query.search === "lee" ? [other] : [yours, other] }),
      );
    const onChange = vi.fn();
    renderField(api, onChange);

    await userEvent.click(screen.getByRole("combobox", { name: "Job" }));
    expect(await screen.findByText("Yours")).toBeInTheDocument();

    await userEvent.type(screen.getByRole("combobox", { name: "Job" }), "lee");
    await waitFor(() =>
      expect(asked).toHaveBeenCalledWith(
        expect.objectContaining({ search: "lee" }),
        expect.anything(),
      ),
    );
    await userEvent.click(await screen.findByRole("option", { name: /Hill St bathroom/u }));

    expect(onChange).toHaveBeenLastCalledWith(other);
    /* Choosing rewrites the box to the job's label; that must not start another search. */
    const calls = asked.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(asked.mock.calls).toHaveLength(calls);
  });

  it("tells the person to keep typing when more match than are shown, and when none do", async () => {
    const api = createFakeApiClient();
    vi.spyOn(api, "listJobs").mockImplementation((query = {}) =>
      Promise.resolve({
        jobs:
          query.search === "none"
            ? []
            : Array.from({ length: 9 }, (_, index) => ({ ...other, id: `job-${index}` })),
      }),
    );
    renderField(api);

    await userEvent.click(screen.getByRole("combobox", { name: "Job" }));
    expect(await screen.findByText(/showing the first 8/iu)).toBeInTheDocument();

    await userEvent.type(screen.getByRole("combobox", { name: "Job" }), "none");
    expect(await screen.findByText(/no open job matches “none”/iu)).toBeInTheDocument();
  });
});

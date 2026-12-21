# Railway production MVP operations

The executable setup and acceptance runbook is
[`infra/railway/README.md`](../../infra/railway/README.md). This document records
the operating decisions for the first small customer installation.

## Deployment baseline

- Region: Railway EU West (Amsterdam).
- Capacity: one public `web` replica and one private `api` replica for one or
  two concurrent users.
- Data: private Railway PostgreSQL plus a private Railway Bucket named `media`.
- Release task: private `migrate` service that runs to completion for each
  release. Initial provisioning also uses a fourth, temporary private
  `bootstrap` service, which is deleted after role verification.
- Worker: omitted until it performs business work.
- Authentication: password-only for the MVP, with a shared 15-to-128-character
  policy enforced whenever a password is set: first-Admin setup, Admin-created
  users and operator Admin recovery.
- Recovery: Railway-native PostgreSQL recovery only; Bucket object history and
  independent backup are deferred and recorded risks.

Only `web` has a public domain. Browser/API traffic stays same-origin and Nginx
forwards `/api/*` to Railway private DNS. The API requires the configured
`PUBLIC_APP_ORIGIN` on unsafe production requests.

## Change control

GitHub autodeploys remain disabled because GitHub-triggered Railway deployments
of monorepo services are independent and do not provide migration ordering.
Every release uses the same reviewed commit in this order:

1. GitHub Actions passes quality, tests and both production-image builds.
2. `migrate` completes successfully with `DATABASE_MIGRATOR_URL` and the
   non-secret `DATABASE_RUNTIME_ROLE`; it never receives `DATABASE_URL` or the
   runtime password.
3. `api` reaches database-backed readiness with only the runtime database URL.
4. `web` reaches the API readiness route through the private proxy.
5. The operator completes the runbook smoke tests and observation period.

Migration failure stops the release before either persistent service changes.
An application rollback redeploys the preceding compatible API/web commit; it
does not rewrite migration history or customer data.

## Secrets and access

- Store passwords and connection URLs only in Railway's variable editor.
- Never copy the PostgreSQL administrator URL into `api`, `web` or `migrate`.
- `api` receives `DATABASE_URL`; `migrate` receives
  `DATABASE_MIGRATOR_URL` and the non-secret runtime role name.
- The first Admin password is entered only at the hidden prompt inside an
  interactive API container shell.
- Admin password recovery uses the runbook's interactive private-container
  command, revokes existing sessions and is recorded as an operator action.
- Disable PostgreSQL's public TCP proxy and do not generate API/migration
  domains.
- Require MFA on the Railway workspace even though application MFA is deferred.

## Backup and incident limits

Enable and monitor the strongest Railway PostgreSQL backup/PITR option on the
selected plan. Restore rehearsals use an isolated Railway environment and
record the restore point, schema version, release commit, checks and recovery
time.

Railway Bucket contents are live data, not an independent backup. The MVP
cannot recover a deleted or overwritten media object from Railway-native
history. During an incident, preserve the Bucket and database before changing
anything. Do not delete a service/project as a retry. Adding a versioned
off-platform media/database copy is the first recovery upgrade after launch.

## Data protection configuration

Set before a customer installation takes real data. None of it has a safe
inferred default, and the software says so rather than guessing.

On the `web` service, at build time:

| Variable                       | What it is                                                           |
| ------------------------------ | -------------------------------------------------------------------- |
| `VITE_DATA_CONTROLLER_NAME`    | The business answerable for the data — its legal name                |
| `VITE_PRIVACY_CONTACT`         | Where a member of staff sends a question or a request                |
| `VITE_COMPANY_NUMBER`          | Companies House number, if a company (blank for a sole trader)       |
| `VITE_REGISTERED_OFFICE`       | Registered office, or business address for a sole trader             |
| `VITE_ICO_REGISTRATION_NUMBER` | The controller's ICO data protection fee registration number         |
| `VITE_ICO_FEE_EXEMPT`          | `true` instead of a registration number, if the controller is exempt |
| `VITE_HOSTING_REGION`          | Where the database and photographs are hosted, in plain words        |

These name the controller in the in-app privacy notice, terms of use and cookie policy. Until they are set the
notice says plainly that nobody has been named, which is honest but is not a
notice. They are read at build time, so changing one needs a redeploy of `web`.

On the retention job:

| Variable                  | Default | What it governs                              |
| ------------------------- | ------- | -------------------------------------------- |
| `RETENTION_AUDIT_DAYS`    | `365`   | Assistant activity, grant history, map edits |
| `RETENTION_CAPTURE_DAYS`  | `90`    | Assisted capture session records             |
| `RETENTION_CHAT_DAYS`     | `90`    | Assistant chats (what was said, not changes) |
| `RETENTION_ALERT_DAYS`    | `90`    | In-app alerts                                |
| `RETENTION_SECURITY_DAYS` | `90`    | Sign-in record (IP address and browser)      |
| `RETENTION_USAGE_DAYS`    | `400`   | Anonymous usage counts (Usage statistics)    |

The same job also makes records anonymous after six years (a leaver's name, a
closed job's customer). That period is fixed, not a variable, because it is the
legal minimum. `--dry-run` reports how many would be changed.

Per-person limits on the paid AI buttons are variables on the `api` service,
and are all optional:

| Variable                | Default | What it governs                            |
| ----------------------- | ------- | ------------------------------------------ |
| `AI_IDENTIFY_PER_HOUR`  | `10`    | Identify presses per person per hour       |
| `AI_IDENTIFY_PER_DAY`   | `50`    | Identify presses per person per 24 hours   |
| `AI_ASSISTANT_PER_HOUR` | `30`    | Assistant messages per person per hour     |
| `AI_ASSISTANT_PER_DAY`  | `150`   | Assistant messages per person per 24 hours |

A value that is not a whole number above zero stops the API starting, rather
than being replaced by a default.

**Schedule a daily Railway cron service** from
`/infra/railway/retain.railway.json` (`RUNTIME_TARGET=api`, cron schedule
`0 3 * * *`), with the migrator credential — not on the `api` service. Its
start command, `node packages/platform/database/dist/retain.js`, runs the
same built entrypoint `pnpm db:retain:prod` runs locally; the packaged image
has no `pnpm` workspace root to resolve `db:retain:prod` itself against, the
same reason `migrate` and `bootstrap` are invoked directly rather than
through `pnpm`. The API's database role deliberately cannot delete audit
records, so that reaching the API does not let somebody erase the evidence of
it; the purge therefore needs `DATABASE_MIGRATOR_URL`, the same credential
the release migration step uses.

Nothing else enforces retention. If this job is not scheduled, records are kept
for ever and the privacy notice's retention periods are untrue.

Run `pnpm db:retain -- --dry-run` before changing a window: it reports what is
out of policy without removing anything, and deletion is not reversible outside
a backup restore. The reasoning behind each period is in
[the retention schedule](../legal/retention-schedule.md).

Also confirm at launch:

- The Railway **region**. An installation serving UK or EU staff should use an
  EU region, which turns the largest international transfer into no transfer.
  Record the choice in
  [records of processing](../legal/records-of-processing.md#international-transfers).
- The rest of the go-live checklist in [`docs/legal/`](../legal/README.md).

## Routine checks

- Confirm the retention job ran, and that its last run reported a plausible
  number of rows rather than silently failing.
- Review deployment failures, API/web CPU and memory, PostgreSQL connections
  and storage, and project spend.
- Test external web health plus proxied API readiness after every release.
- Confirm `/api/v1/version` matches the approved Git SHA.
- Test a private media upload/read/delete after storage or credential changes.
- Review sign-in rate-limit and rejected-origin security events when
  investigating access failures.
- Restore PostgreSQL before launch and quarterly thereafter.

See also [incident response](./incident-response.md),
[personal data breach](./personal-data-breach.md),
[monitoring](./monitoring.md), and the
[Railway infrastructure runbook](../../infra/railway/README.md).

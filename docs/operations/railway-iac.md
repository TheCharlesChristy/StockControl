# Railway infrastructure as code

[`.railway/railway.ts`](../../.railway/railway.ts) describes the Railway project:
services, build and deploy settings, the database, the media bucket, domains and
every variable that is not a secret. It replaces the per-service Config as Code
files in `infra/railway/` (Railway stops reading those on 2027-01-01) and the
click-by-click setup in [`infra/railway/README.md`](../../infra/railway/README.md).

Nothing in the file takes effect until someone runs `railway config apply`.
Railway does not read `.railway/` during a deploy, and merging the pull request
that changes it changes nothing on Railway by itself.

## Where each kind of variable is defined

| Kind                                                                           | Where it lives                                 | Example                                           |
| ------------------------------------------------------------------------------ | ---------------------------------------------- | ------------------------------------------------- |
| Configuration anyone could read                                                | In `railway.ts`, as a string                   | `PORT`, `HOST`, `AI_API_URL`, the `VITE_*` legal  |
| A value Railway supplies (bucket address and keys, another service's hostname) | In `railway.ts`, as a reference                | `ref(media, "ENDPOINT")`, `api.env.RAILWAY_…`     |
| A secret                                                                       | In Railway only; `railway.ts` has `preserve()` | `DATABASE_URL`, `AI_API_KEY`, `RAILWAY_API_TOKEN` |
| A value nobody has confirmed against the live setting yet                      | `preserve()` until someone does                | `PUBLIC_APP_ORIGIN`, `AI_MODEL`                   |

Secrets are never committed. `preserve()` records in the repository that the
variable exists on that service, and Railway keeps whatever value it already
holds. Set or rotate a secret in the dashboard (service, Variables, then the
seal icon so it can no longer be read back) or with
`railway variables --service api --set "AI_API_KEY=…"`.

Local development is separate: `.env` (see `.env.example`) is for your machine
and is never read by Railway.

## Before the first apply

1. **Set the new secrets on Railway first.** `AI_API_KEY` and `AI_MODEL` on
   `api` only (the worker reads them from `api` by reference), and `RAILWAY_API_TOKEN`
   on `api`. `AI_API_URL` is in code,
   and the API and worker refuse to start when only some of URL, key and model
   are set, so applying before the key and model exist breaks both deploys.
2. Check the three values this change guessed, all in one place in the file:
   `AI_API_URL` (OpenAI's documented base URL), `AI_MONTHLY_BUDGET_USD` (`20`;
   with no value there is no cap), and the legal `VITE_*` values.
3. Install the newest Railway CLI and `railway login`. `railway config` is new, so
   `railway --version` should say 5.77.1 or later. If `npm i -g @railway/cli@latest`
   warns that the install script was blocked, rerun it as
   `npm i -g @railway/cli@latest --allow-scripts=@railway/cli`; the script is what
   downloads the program itself. `railway upgrade` also works.

   The `railway` package in `package.json` (the SDK that types this file) is
   pinned to the release that matches the CLI. A newer SDK can emit fields an
   older CLI rejects (3.20.2's Postgres `volume` did, as `Unknown field "volume"`),
   so raise the pin only when the CLI supports it.

## Adopting the existing project

Do **staging first**, then production. Each environment is its own run; the CLI
acts on the environment it is linked to.

```bash
railway link        # choose the project, then the staging environment
railway config migrate cutover
railway config plan
railway config apply
```

- `cutover` clears each service's _Config File_ path so Railway stops reading
  `infra/railway/*.railway.json`. It creates no deployment, and `railway config
migrate undo` reverses it. Until `apply` has run, a redeploy of any service
  would build with the dashboard's setting (Railpack) instead of the Dockerfile,
  so run `plan` and `apply` straight after it and do not release in between.
- `plan` is read-only and hides values. Read it.
- `apply` shows the plan again and asks for confirmation. Say no if anything on
  the stop list below appears.

**Stop and ask if the plan would delete, replace or resize** `Postgres`, its
volume, the `media` bucket or the production domains, or show a changed
`DATABASE_URL`, `PUBLIC_APP_ORIGIN` or any `FLOOR_PLAN_S3_*` value. Each of those
means the file disagrees with Railway about something live.

**Expected on staging**, and fine to accept once you recognise them: Railway
holds things this file leaves out because they are leftovers. The leftover
`bootstrap` service (staging runs it in `sfo`, outside the region the privacy
notice names), an unattached `postgres-volume--kjq` volume in `sfo`, and old
variables such as `DATABASE_ADMIN_URL`, `DATABASE_URL`, `DB_PASSWORD`,
`NEW_MIGRATOR_PASSWORD` and `NEW_RUNTIME_PASSWORD` on `migrate` (it must hold
only the migrator URL) and `DB_PASSWORDS` on `api`. Deleting any of them is
irreversible, so read the plan rather than trusting this list.

When both environments apply cleanly:

1. Run `railway config plan --detailed-exit-code` in each: exit code 0 means
   Railway and the file agree.
2. Open a follow-up change that deletes `infra/railway/*.railway.json` and updates
   `infra/railway/README.md`. Do not delete them before `cutover` has run in both
   environments, or builds fail with "config file not found".
3. Redeploy `web` in each environment so the new `VITE_*` values are built in.

## Changing something later

Edit `railway.ts`, open a pull request, then `railway config plan` and `apply` against
staging, then production. To pick up a change someone made in the dashboard,
`railway config pull` writes what Railway has (variables as `preserve()`) so you can
diff it against the file. Dashboard edits to anything the file declares are
overwritten by the next apply.

## What the file does not manage

- **Secret values**, by design.
- **Generated `*.up.railway.app` domains.** Custom domains are declared.
- **The `retain` cron service.** It is described in the deployment runbook but
  exists in neither environment today, so the retention periods in the privacy
  notice are not being enforced. Add it here (and give it the migrator URL) when it
  is created.
- **`bootstrap`.** It is a one-off step in the runbook and is deleted after use.
- **The release order** (migrate, then api, then web). Applying the file does not
  deploy anything in order; keep following the release procedure.

## Variables the application reads that this file does not set

`RAILWAY_WORKSPACE_ID` is optional for the admin Costs page (it adds the billing
period and Railway's own total) and is not declared here. `RAILWAY_PROJECT_ID` is
supplied by Railway. `VITE_ICO_REGISTRATION_NUMBER` is left out because the business
is exempt from the ICO fee; declare it in `railway.ts` if that changes. See
[the Costs page](./billing.md) for the first.

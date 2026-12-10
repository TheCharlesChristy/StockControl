# Demo data for recordings and training videos

Two ways to make the app look lived-in. Neither is for production.

## On a staging copy: add demo data, delete nothing

`pnpm db:demo` adds about 44 parts with stock, five jobs (assigned, reserved,
collected, one finished and one signed off), stock requests, two vans with
drivers, three suppliers with draft, sent, part-received and received orders,
two supplier invoices (one overdue, one paid) and two stock counts (one posted,
one in progress). It is created by calling the API's own routes as four demo
users, so every figure obeys the same rules as real use.

It **only adds**. Existing accounts, parts, jobs and stock stay as they are. It
adds four users, `demo.admin`, `demo.office`, `demo.engineer1` and
`demo.engineer2`, all with the password `demo-password`, so use it on staging
only.

Staging's database has no public address, so run it inside the existing `api`
service with the Railway CLI. Nothing on staging is changed or created:

```bash
railway login                      # once; the first `ssh` also asks to register an SSH key
railway link                       # pick the project and the staging environment, once
railway ssh -s api -e staging -- ls apps/api/dist/seed        # check demo-data.js is there
railway ssh -s api -e staging -- env ALLOW_STAGING_DEMO_DATA=yes node apps/api/dist/seed/demo-data.js
```

The code has to be in the running `api` image first, so merge it into `develop`
and let staging redeploy. It prints one line per section and a final
`demo.complete`. It refuses to run unless `RAILWAY_ENVIRONMENT_NAME` is
`staging` (or on a developer's own machine) and `ALLOW_STAGING_DEMO_DATA=yes` is
set, and it can never run against production.

If the demo users already exist it stops and says so. Adding another set needs
`--again` on the end of the command. There is no delete: removing demo rows
means resetting the staging database.

It uses the stores that already exist, and needs at least one. Transfers between
stores are skipped if there is only one.

## On your own machine: wipe and rebuild

`pnpm db:seed` clears every business table and rebuilds the original demo world
(4 users, 235 parts, 22 locations on 2 maps, jobs). It is destructive and refuses
`NODE_ENV=production`. Run `pnpm db:demo` straight after it, with
`ALLOW_STAGING_DEMO_DATA=yes` in the environment, for the same extra data:

```bash
pnpm services:up && pnpm db:migrate && pnpm db:seed
ALLOW_STAGING_DEMO_DATA=yes pnpm db:demo
pnpm dev
```

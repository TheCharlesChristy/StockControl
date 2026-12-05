# Enabling assisted stock capture on an existing Railway installation

This is an addendum to [`infra/railway/README.md`](../../infra/railway/README.md),
not a replacement for it. It assumes a working `web`/`api`/PostgreSQL/`media`
installation already following that runbook, and covers only what assisted
stock capture (`docs/stock-capture-technical-spec.md`) adds on top of it.

## Nothing changes until you act

`STOCK_CAPTURE_ENABLED` is read once at API startup and defaults to off. The
commit that adds this feature can be deployed to `api` and `web` exactly like
any other release — migration included — and the running installation behaves
identically to before: no new route is registered, no navigation entry
appears, no new background work runs. Everything below is opt-in, and every
step can be reverted by unsetting one variable (see **Turning it off**).

## What it needs

Assisted stock capture needs exactly one new service, `worker` (the durable job
queue and its handlers). Photographs are identified by an external AI provider
that you configure with an API URL, an API key and a model name, so there are no
model services to run. Without a provider the capture flow still works: a
session reaches `ReviewReady` on barcode evidence alone, and a person can always
type the item in by hand.

The same three provider settings switch on the Assistant chat in the API, which
is independent of this flag. They are described in
[AI provider](#ai-provider-and-what-it-costs) below.

## Deploy the worker and turn the flag on

### 1. Deploy the migration

Release this commit through the normal procedure in
`infra/railway/README.md` — `migrate`, then `api`, then `web` — waiting for
each to succeed before the next. `migrate` applies migration
`0007_assisted_stock_capture` (the seven new tables under the `stockcontrol`
schema) and grants the `stockcontrol_app` runtime role exactly the privileges
`RUNTIME_TABLE_PRIVILEGES` declares for them; no separate grant step exists or
is needed. `api` and `web` start exactly as before — the flag is still unset.

### 2. Create the `worker` service

Create one retained, **private** service named `worker` (no public domain),
connected to this repository and its production branch, Config as Code path
`/infra/railway/worker.railway.json`. Leave GitHub autodeploy disabled, same
as the other retained services.

```text
RUNTIME_TARGET=worker
NODE_ENV=production
DATABASE_URL=<the same private stockcontrol_app URL configured on api>
FLOOR_PLAN_S3_ENDPOINT=${{media.ENDPOINT}}
FLOOR_PLAN_S3_BUCKET=${{media.BUCKET}}
FLOOR_PLAN_S3_REGION=${{media.REGION}}
FLOOR_PLAN_S3_ACCESS_KEY=${{media.ACCESS_KEY_ID}}
FLOOR_PLAN_S3_SECRET_KEY=${{media.SECRET_ACCESS_KEY}}
FLOOR_PLAN_S3_URL_STYLE=virtual
```

Nothing here is new credentials or a new bucket: `worker` downloads,
uploads and deletes objects in the exact `media` Bucket `api` already
presigns uploads into, using the same five connection variables `api`
already has. `DATABASE_URL` is the same runtime-role connection string
already configured on `api` — one role, one set of grants, two processes
reading and writing through it. Do not give `worker` the migrator or
administrator URL.

Leave `PORT` unset. Railway supplies it automatically, and the image's own
`HEALTHCHECK` and `worker.railway.json`'s `healthcheckPath` (`/health/ready`)
already read it the same way `api` and `web` do.

Every other worker variable —`WORKER_HEARTBEAT_MS`, `RECOGNITION_POLL_MS`,
`RECOGNITION_BATCH_SIZE`, `RECOGNITION_LEASE_MS`,
`RECOGNITION_LEASE_RENEWAL_MS`, `WORKER_DATABASE_POOL_MAX`,
`STOCK_CAPTURE_SESSION_LIFETIME_SECONDS`,
`STOCK_CAPTURE_UPLOAD_GRANT_SECONDS` — has a default suitable for a small
installation. Set one only if you have a specific, measured reason to.
`STOCK_CAPTURE_MAX_ATTEMPTS` no longer exists: an identification job is tried
exactly once, because every attempt is a paid call and a retry would spend
money nobody asked for.

The capture queue retains unfinished photographs for 30 days. If
`STOCK_CAPTURE_SESSION_LIFETIME_SECONDS` was set by an earlier deployment,
change it to `2592000`; otherwise the application default already supplies
that value. Committing or cancelling still deletes photographs immediately.

Deploy `worker` and confirm `/health/ready` passes before continuing. It
claims nothing yet — `STOCK_CAPTURE_ENABLED` is still off everywhere, so
`api` never enqueues a job for it to find.

### 3. Turn the flag on

Add to `api`:

```text
STOCK_CAPTURE_ENABLED=true
```

Redeploy `api` from the same commit, then redeploy `web` from the same
commit (it needs no new variables; the flag reaches the browser through the
session response `api` already returns, and this redeploy exists only to
keep the release procedure's "same commit on every service" invariant, not
because `web`'s behaviour depends on its own build). Confirm both readiness
checks pass.

### 4. Smoke-check the capture path

Sign in as an Office or Admin user. **Goods in** now appears in navigation.
Photograph a seeded item's barcode: the photograph should upload, run through
every recognition stage, and return the seeded item as the best match.
Photograph an unlabelled item: with no AI provider configured it reaches
`ReviewReady` recommending manual entry. Let it, type the item in, and post one
stock receipt. With a provider configured, **Identify N with AI** on the Goods in
list reads the photographs (see below). Confirm the item's balance
and transaction log reflect it, and that resubmitting the same confirmation
does not create a second one.

Then confirm the janitor: after the commit above, and again after removing
an in-progress line from **Goods in**, check the `worker` logs for
`capture.cleanup.completed` — the photographs that session declared should
no longer exist in the `media` Bucket under `stock-capture/<sessionId>/`.

## AI provider and what it costs

Set these on **both** `api` and `worker` (the API serves the Assistant, the worker
runs photo identification):

```text
AI_API_URL=https://api.openai.com/v1
AI_API_KEY=<a key created for this installation only>
AI_MODEL=<the model name>
AI_MONTHLY_BUDGET_USD=20
```

`AI_API_URL` is the base of an endpoint that offers OpenAI's Responses API;
`/responses` is added by the application. (Chat Completions is not used: it
refuses function tools on OpenAI's reasoning models with a 400 on
`reasoning_effort`, and OpenAI recommends Responses for new work.) Nothing is
stored on the provider's side: requests are sent with `store: false`.
`AI_REASONING_EFFORT` is optional (`none`, `minimal`, `low`, `medium`, `high`,
`xhigh` or `max`); leave it unset unless the model is one that reasons and you
want it to think less, because a model that does not reason refuses the field. All three of URL, key and model
must be set together or none at all, and in production the URL must be HTTPS.
Leaving all three unset switches every AI feature off and hides nothing else.

How the cost is kept in check:

- **Nothing calls the provider by itself.** Every AI call starts from a button or a Send
  that a person presses. There is no timer, no page-load call and no
  background retry; an identification job is attempted once and a failure is
  shown, never repeated.
- Each press records its model, token counts, estimated cost, time and who
  pressed it in `ai_usage_events`, which the billing page reads. Each response
  also shows the person what that press cost.
- `AI_MONTHLY_BUDGET_USD` stops further presses for the rest of the calendar
  month once the recorded estimate reaches it. If the ledger cannot be read the
  call is refused rather than allowed.
- Only Office and Admin can use AI (the `useAi` capability), one press at a
  time per person, and at most ten a minute.
- Costs are estimates from a built-in price card, not invoices. Check the
  provider's own usage page for the real figure, and set the three
  `AI_PRICE_*_PER_MILLION_USD` variables if the model you chose is not on the
  card; otherwise its calls are recorded with a cost of zero and marked
  unpriced.
- No staff names or usernames are sent to the provider. Photographs and the
  text the person typed are. The privacy notice names the provider's host.

## Retiring `recognition-core` and `recognition-fusion`

The worker no longer calls `recognition-fusion` and ignores the old
`RECOGNITION_FUSION_*` and `VISUAL_INDEX_*` variables. It calls `recognition-core`
only for the own-photo match described below, and only when `RECOGNITION_CORE_URL`
is set. Once the AI provider is working on your installation they can be
stopped, and then removed, in Railway; nothing in the application depends on
them, and stopping them stops their memory billing. Do that deliberately and
only after confirming one successful identification through the provider,
because deleting a Railway service cannot be undone. The previously indexed
visual examples stay in the database untouched.

## Own-photo match (shadow mode)

With `RECOGNITION_CORE_URL` set on the worker, two things happen and neither is
visible to anyone using the app yet:

- Each photograph sent from Goods in is also turned into a comparison by
  `recognition-core` and checked against photographs already attached to items.
  The answer (one item, a short list, or "cannot tell" with the reason and the
  similarities) is written to the worker log as `recognition.visual_shadow` and
  stored with the session's analysis details. Nothing reads it to decide
  anything. It costs nothing per press, but it wakes `recognition-core`
  (`RECOGNITION_SERVICE_WAKE_MS`, default 30 s; `RECOGNITION_CORE_TIMEOUT_MS`,
  default 20 s) and a failure never fails the job.
- Every minute, up to five item photographs not yet enrolled are fetched and
  embedded, so the reference set builds itself from existing item photos
  (`recognition.enrolment` in the log). A photograph that is deleted retires its
  reference. With nothing to enrol, the core is not woken.

The similarity thresholds are uncalibrated. They are meant to be tuned from the
logged similarities before a person is ever asked "is it this item?". Unset
`RECOGNITION_CORE_URL` to switch both off.

## Turning it off

Unset `STOCK_CAPTURE_ENABLED` on `api` (or set it to anything other than
`true`) and redeploy. The routes stop being registered, the navigation entry
disappears, and no new capture work is enqueued. `worker` can be left running
harmlessly idle or stopped independently — stopping it first is not required,
since `api` alone gates whether anything is enqueued for it. The Assistant
is controlled separately: unset `AI_API_URL`, `AI_API_KEY` and
`AI_MODEL` to turn it off. No data is lost:
existing batches, sessions and committed stock transactions are untouched by
turning the flag off, and the capture janitor keeps deleting session
photographs on the schedule it always has, flag or no flag.

## What does not change

Deploying every service in this runbook without ever setting
`STOCK_CAPTURE_ENABLED=true` changes nothing observable about the existing
installation: the migration adds tables nothing else reads yet, `worker`
sits idle claiming no jobs, and `api`/`web` behave exactly as they did
before this commit.

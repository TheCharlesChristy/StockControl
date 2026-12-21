# The Costs page

Admins see what hosting and AI cost under **Costs** in the navigation: the last
31 days, a forecast to the end of the billing period, a breakdown by service,
resource, AI feature and model, and advice on spending less. Nobody else can
open it (`viewBilling` is an Admin-only capability, checked on the server).

Every figure is an **estimate** from usage and published prices, not an
invoice. The page says so, and Railway's and the AI provider's own billing pages
remain the final word.

## Opening the page costs nothing

The page reads two things and writes neither:

- Railway's public GraphQL API (`usage`, `estimatedUsage`, and the workspace's
  billing period and spending limits), which is free to call.
- The `ai_usage_events` ledger in our own database. Rows are written only when
  somebody presses an AI button; the Costs page never starts an AI request.

The page asks for its two halves separately (`GET /api/v1/billing/ai` and
`GET /api/v1/billing/railway`), so the AI figures, which come from our own
database, appear straight away instead of waiting for Railway.

Railway only lets a client read two days of usage at a time, one request after
another, so a month read from nothing is about twenty round trips (around twenty
seconds). To keep that off the page:

- Every finished day, and the last complete page, are saved in the
  `railway_usage_cache` table (migration 0033). After a restart a read asks
  Railway for today and yesterday only: the project, the billing period, the
  estimate and one day request, about five round trips.
- The API starts a read when it boots, so the first visit after a deploy finds
  figures. If the saved page is under ten minutes old it does not even do that.
- A visit never waits more than eight seconds. A saved page older than that is
  shown at once, marked as updating; with nothing saved (only the very first
  time, or after the table is emptied) the page says it is still loading and
  asks again every few seconds while the read carries on, for up to ninety
  seconds. Each day is saved as it arrives, so a read that runs out of time
  still moves the next one forward.
- A saved page more than seven days old is ignored. If the table cannot be read
  or written (before the migration has run, say) the page works as it did
  before: slower, never broken.

Results are also kept in the API process. For ten minutes they are returned as
they are. After that the last figures are returned at once, marked as updating,
while a new read happens behind them. Refresh waits up to eight seconds for a new
read and is honoured at most once a minute, so the page cannot be used to hammer
Railway's rate limit (1,000 requests an hour on Hobby, 10,000 on Pro). A read
that fails is not retried by every visit: the next attempt waits at least a
minute.

Each successful read writes a `billing.railway_loaded` log line with its
`durationMs`, which is the real figure for how long Railway takes.

## Connecting Railway

Set these on the **api** service (not the worker, not the web service):

| Variable               | Needed              | What it is                                                                                                               |
| ---------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `RAILWAY_API_TOKEN`    | yes                 | An account or workspace token with read access to the project. Create it under Railway's account settings, then Tokens.  |
| `RAILWAY_PROJECT_ID`   | no, Railway sets it | Only needed when running somewhere other than Railway.                                                                   |
| `RAILWAY_WORKSPACE_ID` | no                  | Lets the page also show your billing period, Railway's own total (used to check our arithmetic) and any spending limits. |

The token is sent only to `https://backboard.railway.com/graphql/v2`. The
address is fixed in code, so no variable can redirect it. It is never logged or
returned to the browser, and a Railway error body is never echoed: failures
carry only a kind (`unauthorised`, `rate-limited`, `unreachable`, `rejected`).

A project token will not work: those are scoped to one environment and are not
meant for billing data. Use a workspace token.

If the token is missing or rejected the page says so in plain English and still
shows the AI half.

## How the numbers are worked out

Railway's API returns raw quantities, not dollars, so `railway-pricing.ts`
converts them with Railway's published unit prices
(<https://docs.railway.com/pricing/plans>, "Resource usage pricing"):

| Resource | Price                              | Treated as        |
| -------- | ---------------------------------- | ----------------- |
| CPU      | $0.000463 per vCPU-minute          | `CPU_USAGE`       |
| Memory   | $0.000231 per GB-minute            | `MEMORY_USAGE_GB` |
| Network  | $0.05 per GB sent                  | `NETWORK_TX_GB`   |
| Volumes  | $0.15 per GB-month (per GB-minute) | `DISK_USAGE_GB`   |

The units the API returns are assumed (per-minute accumulation, matching how
Railway invoices), not confirmed against a live token. That is why, when
`RAILWAY_WORKSPACE_ID` is set, the page compares its own total for the current
period with Railway's `currentUsage` and shows a warning if they differ by more
than 25 percent. **When first connecting, check that comparison.** If it is
off by a factor near 60, a unit assumption in `railway-pricing.ts` is wrong.

Not counted: backups and bucket storage (Railway prices them separately), and
the subscription fee and included-usage credit, which are billing-plan matters
rather than usage.

## Forecast

A run-rate projection: spend so far in the period plus the average of the last
seven finished days for each day remaining, with a range of one standard
deviation either side. It does not model growth or weekly cycles; with few days
of history the page labels it low confidence rather than drawing a confident
curve. Railway's own estimate is shown alongside when it provides one.

## Advice

`advice.ts` produces the "How to spend less" list from the same figures. A
saving in dollars is only quoted where recorded usage supports it (the cost of
failed AI requests, an AI budget overshoot). Everything else says what to check
and why, with no invented amount. No advice suggests a third-party service,
because the product promises the browser reaches nobody else.

## AI spend

AI costs come from `ai_usage_events`, priced at call time from the rate card
that was in force, so a later price change never rewrites an earlier month. A
row with no `pricing_basis` means the model had no known price: those requests
are counted separately and flagged, never treated as free. If
`AI_MONTHLY_BUDGET_USD` is set, the page shows the month against it.

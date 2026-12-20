# Railway production MVP

> **Moving to code.** The project is now also described in
> [`.railway/railway.ts`](../../.railway/railway.ts), which replaces the Config as
> Code files below once it has been adopted
> ([how](../../docs/operations/railway-iac.md)). Until then this directory remains
> the source of truth.

This directory is the deployment source of truth for one small StockControl
customer installation on Railway. The intended production shape is:

```text
Internet -> web (public Nginx/React) -> api (private NestJS)
                                         |-> PostgreSQL (private)
                                         `-> media Bucket (private)

migrate (private, runs to completion) -> PostgreSQL
```

Run one `web` and one `api` replica in Railway EU West (Amsterdam). Only `web`
receives a public domain.

`worker` is an optional service for the assisted stock capture feature (gated
off by `STOCK_CAPTURE_ENABLED` until a customer opts in) and is not part of this
base installation. Photographs are identified by an external AI provider set up
with `AI_API_URL`, `AI_API_KEY` and `AI_MODEL`, so there are no model services
to run; installations that still have `recognition-core` and `recognition-fusion`
can retire them. See
[`docs/operations/railway-stock-capture.md`](../../docs/operations/railway-stock-capture.md)
before deploying any of them.

## What the repository controls

Railway Config as Code controls each service's build, health check, restart
policy, region and replica count:

| Service     | Lifecycle | Config path                             | `RUNTIME_TARGET` | Process                                                   |
| ----------- | --------- | --------------------------------------- | ---------------- | --------------------------------------------------------- |
| `web`       | Retained  | `/infra/railway/web.railway.json`       | `web`            | Image default                                             |
| `api`       | Retained  | `/infra/railway/api.railway.json`       | `api`            | Image default                                             |
| `migrate`   | Retained  | `/infra/railway/migrate.railway.json`   | `api`            | `node packages/platform/database/dist/migrate.js`         |
| `bootstrap` | Temporary | `/infra/railway/bootstrap.railway.json` | `api`            | `node packages/platform/database/dist/bootstrap-roles.js` |
| `retain`    | Scheduled | `/infra/railway/retain.railway.json`    | `api`            | `node packages/platform/database/dist/retain.js`, daily   |

The paths are absolute repository paths entered under each Railway service's
**Settings -> Config as Code**. Keep the repository root as the source root.
Railway combines these files with dashboard settings, with the files taking
precedence for settings they declare.

The root Dockerfile selects the final image using the `RUNTIME_TARGET` build
argument. Railway makes a service variable available during Docker builds
because the Dockerfile declares the matching `ARG`. The same mechanism maps
`RAILWAY_GIT_COMMIT_SHA` into the image labels and `/api/v1/version` response.

## First installation

### 1. Create the project and data services

1. Create an empty Railway project and select **EU West (Amsterdam)** for the
   production environment.
2. Add Railway PostgreSQL and name the service `Postgres`.
3. Disable/remove PostgreSQL's public TCP proxy. Application traffic must use
   its private hostname.
4. Enable Railway PostgreSQL point-in-time recovery or the strongest native
   backup option available on the chosen plan.
5. Add a private Railway Bucket and name it `media`.

Railway-only recovery is an explicit MVP tradeoff. PostgreSQL recovery covers
the database, but Railway Buckets do not currently provide object versioning,
lifecycle rules or native snapshots. Accidental media replacement/deletion may
therefore be unrecoverable. Export irreplaceable media before destructive
maintenance and add an independent versioned copy in a later upgrade.

### 2. Create services without deploying them

Create three retained services named exactly `migrate`, `api` and `web`. Step 4
creates a fourth, temporary `bootstrap` service and deletes it after successful
role verification. Connect each retained service to this GitHub repository and
its production branch only after setting its Config as Code path and variables.
Do not create a public domain for `api` or `migrate`. Generate a temporary
Railway HTTPS domain for `web` before the first API deployment so its exact
origin can be configured on `api`.

Disable GitHub autodeploys for all three services. Production releases are
ordered manually (`migrate`, then `api`, then `web`) so independent GitHub
deployments cannot start application code before its schema is ready. Keep the
GitHub Actions workflow as a required branch check.

### 3. Configure variables

Do not put real values in this repository. Use Railway's secret-aware variable
editor and reference variables where shown.

#### `web`

```text
RUNTIME_TARGET=web
PORT=8080
API_HOST=${{api.RAILWAY_PRIVATE_DOMAIN}}
API_PORT=3000
MCP_ENABLED=true
```

The browser uses relative `/api/*` URLs. Nginx resolves `API_HOST` using the
container's current DNS resolver, so the private API can move between Railway
hosts without rebuilding the web image.

`web`'s `MCP_ENABLED` has to agree with `api`'s below: Nginx gates `/mcp` and
every OAuth endpoint on its own copy of the flag and returns 404 when it is
false, regardless of whether the API is configured for MCP. Set both to
`false` together if this installation is not connecting ChatGPT.

#### `api`

```text
RUNTIME_TARGET=api
NODE_ENV=production
HOST=::
PORT=3000
PUBLIC_APP_ORIGIN=https://<the exact web domain>
MCP_ENABLED=true
MCP_READ_TOOLS_ENABLED=true
MCP_WRITE_TOOLS_ENABLED=false
MCP_PUBLIC_BASE_URL=https://<the exact web domain>
MCP_CLIENT_ID=stockcontrol-chatgpt
MCP_REDIRECT_URI=https://chatgpt.com/connector/oauth/<connector-id>,https://claude.ai/api/mcp/auth_callback
MCP_TOKEN_HASH_KEY=<random secret of at least 32 characters when MCP_ENABLED=true>
MCP_ACCESS_TOKEN_MINUTES=15
MCP_REFRESH_TOKEN_DAYS=30
MCP_MAX_TOOL_SECONDS=30
MCP_ABANDONED_CALL_SECONDS=300
TRUSTED_PROXY_HOPS=1
DATABASE_URL=<private URL for stockcontrol_app>
DATABASE_POOL_MAX=5
LOG_LEVEL=info
FLOOR_PLAN_S3_ENDPOINT=${{media.ENDPOINT}}
FLOOR_PLAN_S3_BUCKET=${{media.BUCKET}}
FLOOR_PLAN_S3_REGION=${{media.REGION}}
FLOOR_PLAN_S3_ACCESS_KEY=${{media.ACCESS_KEY_ID}}
FLOOR_PLAN_S3_SECRET_KEY=${{media.SECRET_ACCESS_KEY}}
FLOOR_PLAN_S3_URL_STYLE=virtual
```

`HOST=::` makes the API listen on IPv6 as well as IPv4. Railway's private
network hands `web` both addresses for `api`; with `0.0.0.0` the IPv6 attempt
is refused and Nginx briefly marks the upstream unavailable before falling
back to IPv4.

`MCP_REDIRECT_URI` accepts a comma-separated list, one entry per connected AI
client's own OAuth callback. `MCP_CLIENT_ID` stays a single shared value — it
carries no authentication weight for a public PKCE client — so adding a new
client (Claude, or anything else) that reuses it only means appending its
callback URL to this list; nothing else about `MCP_CLIENT_ID` changes. Every
entry still has to match exactly: nothing here becomes a prefix or wildcard.

`TRUSTED_PROXY_HOPS` is how many reverse proxies stand between the browser and
the API — one, the `web` Nginx service, in the shape above. It decides which
`X-Forwarded-For` entry becomes the client address, and that address keys the
per-source sign-in throttle, so an over-generous value lets a caller choose its
own throttle bucket by sending the header itself. Change it only when the
deployment really does gain a hop.

Railway's public proxy sits in front of `web`, so the address Nginx sees is that
proxy's (`100.64.0.0/10`), not the visitor's. `web-nginx.conf.template` therefore
reads `X-Real-IP` from that range only and passes the visitor on as the last
`X-Forwarded-For` entry. After a deploy, the first field of the `web` access log
should be a visitor's address; if it is still `100.64.x.x`, the throttle is
again shared by everyone.

`DATABASE_URL` must use the Postgres service's **private** hostname. With
`NODE_ENV=production` the API refuses to start on a public database host unless
the URL also carries `sslmode=require` (or `verify-full`), because that traffic
would otherwise cross the internet carrying the role's password in the clear.
The same rule applies to `DATABASE_MIGRATOR_URL` on the `migrate` service. If a
recovery step genuinely needs the public TCP proxy, append the `sslmode`
parameter rather than removing the check.

`PUBLIC_APP_ORIGIN` is one origin with scheme and no trailing slash. Update it
when replacing a temporary Railway domain with the customer domain. It also
decides the session cookie: an `https` origin makes the cookie `Secure` and
host-locked with the `__Host-` prefix. Production
unsafe requests with a missing or different `Origin` are rejected.

The five Bucket connection variables are an all-or-none set. `virtual` is
required for current Railway Buckets; local MinIO continues to use `path`.

Optional GitHub issue reporting requires `GITHUB_REPOSITORY` and a fine-grained
`GITHUB_TOKEN` with Issues read/write access. Leave both unset if that feature
is not required; the web control is hidden when either value is unavailable.

#### `migrate`

```text
RUNTIME_TARGET=api
NODE_ENV=production
DATABASE_MIGRATOR_URL=<private URL for stockcontrol_migrator>
DATABASE_RUNTIME_ROLE=stockcontrol_app
```

Do not give `migrate` the runtime URL. Do not give `api` the administrator or
migrator URL. The migration process exits zero after a successful integrity
check and non-zero on any migration failure.

#### `retain`

```text
RUNTIME_TARGET=api
NODE_ENV=production
DATABASE_MIGRATOR_URL=<private URL for stockcontrol_migrator>
DATABASE_RUNTIME_ROLE=stockcontrol_app
```

Same credential as `migrate`, for the same reason: the runtime role cannot
delete audit records, so the nightly purge needs the migrator's. Set Railway's
**Cron Schedule** to match `/infra/railway/retain.railway.json`'s
`deploy.cronSchedule` (daily), or update the file if that changes — see
[data protection configuration](../../docs/operations/railway-deployment.md#data-protection-configuration)
for the retention windows themselves.

### 4. Bootstrap PostgreSQL

Create a temporary private service named `bootstrap` from the same repository,
using `/infra/railway/bootstrap.railway.json`, `RUNTIME_TARGET=api`, and these
three secrets:

```text
DATABASE_ADMIN_URL=${{Postgres.DATABASE_URL}}
DATABASE_MIGRATOR_URL=postgresql://stockcontrol_migrator:<64-hex-secret>@${{Postgres.PGHOST}}:${{Postgres.PGPORT}}/${{Postgres.PGDATABASE}}
DATABASE_URL=postgresql://stockcontrol_app:<different-64-hex-secret>@${{Postgres.PGHOST}}:${{Postgres.PGPORT}}/${{Postgres.PGDATABASE}}
```

Generate each 64-hex-character value independently from 32 random bytes using
a password manager or approved secret generator. Both proposed URLs must use
the same private host, port and database as `DATABASE_ADMIN_URL`; only their
username/password differs.

Deploy `bootstrap` once and require a successful, completed deployment. Its
command is:

```text
node packages/platform/database/dist/bootstrap-roles.js
```

The command refuses endpoint/database mismatches or unsafe pre-existing role
attributes. It restricts public privileges and creates the migrator/runtime
boundary without printing connection strings or passwords. On a safe rerun it
does not rotate compatible existing-role passwords; instead, it connects
through both supplied role URLs and verifies their identity/database, so a
wrong or stale secret fails closed.

For a deliberate credential rotation, use this order:

1. Put both proposed URLs on `bootstrap` only. Do not update `migrate`,
   `retain`, `api` or `worker` yet.
2. Set `DATABASE_ROLE_BOOTSTRAP_ROTATE_PASSWORDS=true` on `bootstrap`,
   deploy it once and require the
   `{"event":"database.roles.bootstrap.complete"}` log line.
3. Remove the rotation flag (or set it to `false`) before any later bootstrap
   run.
4. Copy the exact verified migrator URL to both `migrate` and `retain`.
   Deploy `migrate` and require a completed migration. `retain` picks up the
   new URL on its next scheduled run; update it before then, or the nightly
   purge fails to authenticate and expired records stop being removed.
5. Copy the exact verified runtime URL to both `api` and `worker`, then
   deploy them and require their readiness checks to pass.
6. Delete the entire temporary `bootstrap` service. This removes
   `DATABASE_ADMIN_URL` from the application deployment surface.

If a rollout was started out of order, PostgreSQL logs identify which role is
rejecting its password. Keep the previous healthy application deployments in
place, run the rotation through `bootstrap`, and resume at step 4. Do not
change `Postgres.POSTGRES_PASSWORD` on an initialized volume as a shortcut:
the image uses that value during first initialization and changing the Railway
variable does not alter the existing PostgreSQL owner's password.

Never use `scripts/postgres/init/001_roles.sql` against Railway. It contains
fixed local-development names and passwords.

### 5. Deploy, migrate and create the Admin

1. Confirm `PUBLIC_APP_ORIGIN` is the exact temporary web HTTPS origin.
2. Deploy the `migrate` service from the approved commit and wait for a
   successful, completed deployment.
3. Deploy `api` from the same commit and wait for
   `/api/v1/health/ready` to pass.
4. Deploy `web`. Its Railway health check is Nginx's own `/health`, so the web
   service reports on the web service. Prove the proxy path separately with the
   readiness check in step 6 — a health check that reached through to the API
   would mark `web` unhealthy whenever `api` restarts, which is precisely the
   window this release order creates.
5. Open an interactive shell in the API deployment (right-click `api` and copy
   Railway's SSH command), then run:

   ```text
   node apps/api/dist/setup-first-admin.js --username <admin-username> --display-name "<admin name>"
   ```

   Add `--email <admin-email>` if the Admin has an address worth recording. It
   is contact information only — nothing is ever sent to it — and the account
   works without one.

   Enter and confirm the password at the hidden terminal prompts. Production
   passwords must contain 15 to 128 Unicode characters. The setup refuses to
   run if any user already exists and never prints the password.

   This is the one account whose password nobody else has ever known, which is
   why it is not marked for a forced change. Every account created afterwards
   is: the Admin types the first password, so the application requires its owner
   to replace it before they can do anything else.

   If this installation already had accounts before the password-management
   release, reset each one from **Team -> the person -> Reset password**. Until
   you do, those accounts are still using a password an Admin chose and knows.

6. Sign in as the Admin and complete the smoke checks below.
7. Add the customer domain to `web`, wait for managed TLS, change
   `PUBLIC_APP_ORIGIN`, and redeploy `api` then `web`.

Do not run `pnpm db:seed` in production. The demo seed is destructive and is
also guarded from running when `NODE_ENV=production`.

## Release procedure

For every production release:

1. Merge only after GitHub Actions is green.
2. Record the commit SHA and confirm the working migration is backward
   compatible with the currently active API.
3. Use **Deploy Latest Commit** on `migrate`; require a successful completion.
4. Deploy that same commit to `api`; require readiness.
5. Deploy that same commit to `web`; require proxied readiness.
6. Run the smoke checks and observe logs/metrics before closing the release.

If migration fails, stop and leave the existing API/web deployments active.
For an application regression with a compatible schema, redeploy the preceding
API and web commit. Never roll a database backward by editing migration history.

## Smoke checks

Replace `APP_ORIGIN` with the exact HTTPS origin. Unsafe requests include the
same-origin `Origin` header required by the API.

```bash
curl --fail --show-error --silent "$APP_ORIGIN/health"
curl --fail --show-error --silent "$APP_ORIGIN/api/v1/health/live"
curl --fail --show-error --silent "$APP_ORIGIN/api/v1/health/ready"
curl --fail --show-error --silent "$APP_ORIGIN/api/v1/version"
test "$(curl --silent --output /dev/null --write-out '%{http_code}' \
  -H "Origin: $APP_ORIGIN" \
  -H 'Content-Type: application/json' \
  --data '{"email":"nobody@example.invalid","password":"intentionally-invalid"}' \
  "$APP_ORIGIN/api/v1/auth/sign-in")" = 401
```

Then verify in a browser:

- the Admin can sign in and an invalid password is rejected;
- the session cookie is `HttpOnly`, `Secure`, `SameSite=Lax` and scoped to `/`;
- an authenticated inventory read and one reversible stock operation work;
- a floor plan or item photo can be uploaded, viewed and deleted;
- `/api/*` works only through `web` and the API has no public domain;
- the response includes CSP, HSTS, frame, content-type, referrer and camera
  permission headers; and
- `/api/v1/version` reports the deployed Git commit rather than `unknown`.

## Admin password recovery

Self-service password reset is deferred for the MVP. If the Admin loses their
password, open an interactive shell in the private API deployment and run:

```text
node apps/api/dist/reset-admin-password.js --username <admin-username>
```

Enter and confirm the replacement at the hidden prompts. The command requires
the normalized username to identify one active Admin, enforces the same
15-to-128-character policy, updates the hash atomically and revokes every
session for that account. It does not print the username or password. Record the
operator, time and reason in the incident or support record without recording
the secret.

## Recovery and routine operation

- Configure Railway deployment-failure and resource alerts for all persistent
  services, plus a monthly project-spend limit appropriate to two users.
- Check PostgreSQL recovery status after every material Railway configuration
  change. Rehearse a restore into a separate environment before launch and
  quarterly thereafter.
- A database restore does not restore the `media` Bucket. Preserve the current
  Bucket while investigating any data incident.
- Record the restore point, restored service, schema version, commit, smoke
  results and measured recovery time.
- Never delete a project, PostgreSQL service or Bucket as a retry mechanism.

Railway references: [Config as Code](https://docs.railway.com/config-as-code/reference),
[Dockerfiles](https://docs.railway.com/builds/dockerfiles),
[private networking](https://docs.railway.com/networking/private-networking),
[PostgreSQL](https://docs.railway.com/databases/postgresql), and
[storage buckets](https://docs.railway.com/storage-buckets).

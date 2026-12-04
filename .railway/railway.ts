/**
 * The Railway project, as code: services, their build and deploy settings, the
 * database, the media bucket and every variable that is not a secret.
 *
 * `railway config plan` and `railway config apply` run this file once per
 * environment (the one the CLI is linked to), so `production` and `staging`
 * share one definition and differ only where `ctx` says so below. Railway does
 * not read this file during a deploy; nothing here takes effect until someone
 * applies it. How to do that safely: docs/operations/railway-iac.md.
 *
 * Where a variable lives decides who can see it:
 *
 *  - A plain string is configuration, not a secret. It is reviewed in a pull
 *    request like any other code, so it must be safe to read in a public
 *    repository.
 *  - `ref(...)` / `service.env.NAME` is a reference Railway resolves itself
 *    (`${{media.ENDPOINT}}`). The secret never passes through this file.
 *  - `preserve()` means "this variable exists and Railway keeps the value it
 *    already has". Secrets are declared this way so that the file records that
 *    they exist, and where, without ever containing them. Set or rotate them
 *    in the dashboard (Variables, then Seal) or with `railway variables set`.
 *
 * Do not write a password, key or token into this file. A value that is not
 * secret but that nobody has confirmed yet is also `preserve()` until someone
 * does, so that applying this file cannot silently change a live value.
 */
import {
  bucket,
  defineRailway,
  github,
  postgres,
  preserve,
  ref,
  service,
  type ServiceConfigInput,
} from "railway/iac";

const REPOSITORY = "TheCharlesChristy/StockControl";

// The one Railway region every service shares. The privacy notice states it
// (VITE_HOSTING_REGION), so moving a service is a legal change, not a tuning one.
const REGION = "europe-west4-drams3a";

export default defineRailway((ctx, project) => {
  const production = ctx.isEnvironment("production");
  if (!production && !ctx.isEnvironment("staging")) {
    // Guessing would let an experiment environment inherit production's domains.
    throw new Error(
      `.railway/railway.ts only knows the "production" and "staging" environments, not "${ctx.environmentName ?? "unknown"}".`,
    );
  }

  const media = bucket("media", { region: "ams" });

  // The data volume is deliberately not declared. The `volume` option arrived in
  // railway SDK 3.20.2, but Railway CLI 5.77.1 (the newest at the time) rejects
  // it with `Unknown field "volume"`, so the SDK is pinned to 3.20.1. The volume
  // is production 500 MB, staging 5000 MB. Railway can grow one in place but
  // treats shrinking one as destructive: if a plan ever shows the Postgres
  // volume being resized or deleted, stop. Declare the size here once a CLI
  // release accepts it, and move the SDK pin up with it.
  const postgresDatabase = postgres("Postgres", { region: REGION });

  const source = github(REPOSITORY, {
    branch: production ? "main" : "develop",
    // Releases are ordered by hand (migrate, then api, then web) so that no
    // service starts on code whose schema is not there yet; a green check
    // suite must not trigger one on its own.
    checkSuites: false,
  });

  /**
   * Everything the root Dockerfile services share. The Dockerfile chooses its
   * final stage from RUNTIME_TARGET, so each service sets that variable and the
   * watch patterns below keep a change to one service from rebuilding the rest.
   */
  const dockerfile = (options: {
    watchPatterns: string[];
    startCommand?: string;
    healthcheckPath?: string;
    restart: "ALWAYS" | "NEVER";
    rolling?: boolean;
  }): Omit<ServiceConfigInput, "env" | "variables"> => ({
    source,
    build: {
      builder: "DOCKERFILE",
      buildEnvironment: "V3",
      dockerfilePath: "Dockerfile",
      watchPatterns: [
        ...options.watchPatterns,
        "/.railway/railway.ts",
        "/.dockerignore",
        "/Dockerfile",
      ],
    },
    deploy: {
      ...(options.startCommand === undefined ? {} : { startCommand: options.startCommand }),
      ...(options.healthcheckPath === undefined
        ? {}
        : { healthcheckPath: options.healthcheckPath, healthcheckTimeout: 300 }),
      restartPolicyType: options.restart,
      // Sleeping stops billing while nobody is using the installation, at the
      // price of a few seconds to wake. It is the current setting everywhere.
      sleepApplication: true,
      multiRegionConfig: { [REGION]: { numReplicas: 1 } },
      // Old and new deployments overlap so a release never drops requests.
      ...(options.rolling === true ? { overlapSeconds: 30, drainingSeconds: 30 } : {}),
    },
  });

  const nodeWatch = ["/packages/**", "/package.json", "/pnpm-lock.yaml", "/pnpm-workspace.yaml"];

  // Bucket credentials are references: Railway owns them and rotates them.
  const mediaStorage = {
    FLOOR_PLAN_S3_ENDPOINT: ref(media, "ENDPOINT"),
    FLOOR_PLAN_S3_BUCKET: ref(media, "BUCKET"),
    FLOOR_PLAN_S3_REGION: ref(media, "REGION"),
    FLOOR_PLAN_S3_ACCESS_KEY: ref(media, "ACCESS_KEY_ID"),
    FLOOR_PLAN_S3_SECRET_KEY: ref(media, "SECRET_ACCESS_KEY"),
    // Current Railway buckets require virtual-hosted addressing.
    FLOOR_PLAN_S3_URL_STYLE: "virtual",
  } as const;

  // AI is all or nothing: the API and the worker refuse to start when only some
  // of URL, key and model are set (a worker deploy crash-looped on exactly that
  // in staging). The key and model are set once, on api; the worker below
  // references them so the two cannot drift apart. Set them on api in Railway
  // BEFORE applying this file.
  const aiShared = {
    AI_API_URL: "https://api.openai.com/v1",
    // Stops further paid calls for the rest of the calendar month once the
    // recorded estimate reaches it. With no value there is no cap at all.
    AI_MONTHLY_BUDGET_USD: "20",
  } as const;

  const api = service("api", {
    ...dockerfile({
      watchPatterns: ["/apps/api/**", ...nodeWatch],
      healthcheckPath: "/api/v1/health/ready",
      restart: "ALWAYS",
      rolling: true,
    }),
    env: {
      RUNTIME_TARGET: "api",
      NODE_ENV: "production",
      // `::` listens on IPv6 as well as IPv4. Railway's private network hands
      // web both addresses; with 0.0.0.0 the IPv6 attempt is refused first.
      HOST: "::",
      PORT: "3000",
      LOG_LEVEL: "info",
      DATABASE_POOL_MAX: "5",
      // The runtime role's URL carries its password.
      DATABASE_URL: preserve(),
      ...mediaStorage,
      // Unconfirmed against the live value; a wrong origin makes every sign-in
      // fail the same-origin check. Move into code once someone has confirmed.
      PUBLIC_APP_ORIGIN: preserve(),
      STOCK_CAPTURE_ENABLED: preserve(),
      GITHUB_REPOSITORY: preserve(),
      GITHUB_TOKEN: preserve(),
      ...aiShared,
      AI_API_KEY: preserve(),
      AI_MODEL: preserve(),
      // The admin Costs page reads Railway's usage API with this. It is
      // sensitive: it can read the project's spend.
      RAILWAY_API_TOKEN: preserve(),
      // Staging also runs the private ChatGPT connector; production does not.
      ...(production
        ? {}
        : {
            MCP_ENABLED: preserve(),
            MCP_READ_TOOLS_ENABLED: preserve(),
            MCP_WRITE_TOOLS_ENABLED: preserve(),
            MCP_CLIENT_ID: preserve(),
            MCP_REDIRECT_URI: preserve(),
            MCP_PUBLIC_BASE_URL: preserve(),
            MCP_TOKEN_HASH_KEY: preserve(),
          }),
    },
  });

  const web = service("web", {
    ...dockerfile({
      watchPatterns: [
        "/apps/web/**",
        "/packages/contracts/**",
        "/packages/modules/locations/**",
        "/infra/railway/15-stockcontrol-runtime.envsh",
        "/infra/railway/web-nginx.conf.template",
        "/package.json",
        "/pnpm-lock.yaml",
        "/pnpm-workspace.yaml",
      ],
      healthcheckPath: "/health",
      restart: "ALWAYS",
      rolling: true,
    }),
    // Only web is public. api, worker and migrate have no domain on purpose.
    ...(production
      ? {
          domains: [
            { domain: "christyplumbingstock.com", port: 8080 },
            { domain: "www.christyplumbingstock.com", port: 8080 },
          ],
        }
      : {}),
    env: {
      RUNTIME_TARGET: "web",
      PORT: "8080",
      // Nginx resolves this at run time, so the API can move hosts unbuilt.
      API_HOST: api.env.RAILWAY_PRIVATE_DOMAIN,
      API_PORT: "3000",
      ...(production ? {} : { MCP_ENABLED: preserve() }),

      // Read by Vite at BUILD time (see the ARGs in the Dockerfile), so
      // changing one needs a new web deployment, not a restart. None of them is
      // secret: every one is printed in the public privacy notice.
      VITE_DATA_CONTROLLER_NAME: "Christy Plumbing & Heating Limited",
      VITE_COMPANY_NUMBER: "07172135",
      VITE_REGISTERED_OFFICE: "40 Kimbolton Road, Bedford, MK40 2NR",
      // Exempt from the ICO data protection fee, so there is no registration
      // number to publish. If that changes, add VITE_ICO_REGISTRATION_NUMBER.
      VITE_ICO_FEE_EXEMPT: "true",
      VITE_HOSTING_REGION: "Netherlands (europe-west4)",
      VITE_PRIVACY_CONTACT: "info@christyplumbing.co.uk",
    },
  });

  const worker = service("worker", {
    ...dockerfile({
      watchPatterns: ["/apps/worker/**", ...nodeWatch],
      startCommand: "node apps/worker/dist/main.js",
      healthcheckPath: "/health/ready",
      restart: "ALWAYS",
      rolling: true,
    }),
    env: {
      RUNTIME_TARGET: "worker",
      NODE_ENV: "production",
      DATABASE_URL: preserve(),
      ...mediaStorage,
      ...aiShared,
      AI_API_KEY: api.env.AI_API_KEY,
      AI_MODEL: api.env.AI_MODEL,
      // Left over from the self-hosted recognition services. The worker ignores
      // them; they stay declared only so the first apply deletes nothing. Remove
      // them in the same change that retires recognition-core and -fusion.
      RECOGNITION_CORE_URL: preserve(),
      RECOGNITION_FUSION_URL: preserve(),
      RECOGNITION_FUSION_API_KEY: preserve(),
      RECOGNITION_FUSION_TIMEOUT_MS: preserve(),
      VISUAL_INDEX_EMBEDDING_MODEL: preserve(),
    },
  });

  // Runs to completion on each release and then stops, so it never restarts.
  const migrate = service("migrate", {
    ...dockerfile({
      watchPatterns: ["/apps/api/**", ...nodeWatch],
      startCommand: "node packages/platform/database/dist/migrate.js",
      restart: "NEVER",
    }),
    env: {
      RUNTIME_TARGET: "api",
      NODE_ENV: "production",
      // The only service that holds the schema-changing credential. It must
      // never be given the runtime URL, nor the runtime the migrator URL.
      DATABASE_MIGRATOR_URL: preserve(),
      DATABASE_RUNTIME_ROLE: "stockcontrol_app",
    },
  });

  // The self-hosted recognition services are retired by the external AI
  // provider but still deployed; they stay here so that applying this file does
  // not delete them. Retire them by deleting these two blocks and the worker's
  // legacy variables above, once one identification has worked end to end.
  const recognitionCore = service("recognition-core", {
    ...dockerfile({
      watchPatterns: ["/services/recognition-core/**", "/models/manifest.lock.json"],
      healthcheckPath: "/health/ready",
      restart: "ALWAYS",
      rolling: true,
    }),
    env: { RUNTIME_TARGET: "recognition-core", PORT: "8000" },
  });

  const recognitionFusion = service("recognition-fusion", {
    ...dockerfile({
      watchPatterns: ["/services/recognition-fusion/**", "/models/manifest.lock.json"],
      healthcheckPath: "/health",
      restart: "ALWAYS",
      rolling: true,
    }),
    env: {
      RUNTIME_TARGET: "recognition-fusion",
      PORT: "8000",
      RECOGNITION_FUSION_API_KEY: preserve(),
      RECOGNITION_FUSION_MODEL_PATH: preserve(),
      RECOGNITION_FUSION_MMPROJ_PATH: preserve(),
      LLAMA_ARG_THREADS: preserve(),
      LLAMA_ARG_THREADS_BATCH: preserve(),
      LLAMA_ARG_IMAGE_MAX_TOKENS: preserve(),
    },
  });

  return project("Christy Plumbing Stock Control", {
    id: "892b5ffb-1bb1-4462-8ec8-5b441f96e4c3",
    resources: [
      postgresDatabase,
      media,
      migrate,
      api,
      web,
      worker,
      recognitionCore,
      recognitionFusion,
    ],
  });
});

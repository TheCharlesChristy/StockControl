import { Module, type Provider } from "@nestjs/common";
import { APP_GUARD, APP_INTERCEPTOR, Reflector } from "@nestjs/core";

import {
  GetLiveness,
  GetReadiness,
  GetVersion,
  type Clock,
  type ReadinessChecks,
  type VersionInformationProvider,
} from "@stockcontrol/module-system";
import {
  CorrelationContext,
  EnvironmentVersionProvider,
  ReadinessRegistry,
  StructuredLogger,
  SystemClock,
} from "@stockcontrol/platform";
import {
  createRuntimeDatabase,
  loadRuntimeDatabaseConfiguration,
  PostgresReadinessCheck,
  type StockControlDatabase,
} from "@stockcontrol/platform-database";
import {
  AiClient,
  createKyselyAiUsageLedger,
  loadAiConfiguration,
} from "@stockcontrol/platform-ai";
import type { Kysely } from "kysely";

import { AiController } from "./ai/ai.controller";
import { AssistantController } from "./assistant/assistant.controller";
import { loadAiPersonLimits } from "./ai/person-limits";
import { AssistantService } from "./assistant/assistant.service";
import { AiGateway } from "./ai/ai-gateway";
import { API_TOKENS } from "./api.tokens";
import { AuthController } from "./auth/auth.controller";
import { AuthenticationGuard } from "./auth/auth.guard";
import { ExpiredSessionSweeper } from "./auth/expired-session-sweeper";
import { loadPublicAppOrigin, RequestOriginGuard } from "./auth/request-origin.guard";
import { SessionService } from "./auth/session-service";
import { SignInRateLimiter } from "./auth/sign-in-rate-limiter";
import { ActivityLogController } from "./activity-log/activity-log.controller";
import { ActivityLogService } from "./activity-log/activity-log.service";
import { UsageStatisticsController } from "./usage-statistics/usage-statistics.controller";
import { UsageStatisticsService } from "./usage-statistics/usage-statistics.service";
import { ActivityRecorder } from "./activity-log/activity-recorder";
import { AuditInterceptor } from "./activity-log/audit.interceptor";
import { AiUsageReader } from "./billing/ai-usage-reader";
import { loadBillingConfiguration } from "./billing/billing-configuration";
import { BillingController } from "./billing/billing.controller";
import { BillingService } from "./billing/billing.service";
import { RailwayDayStore, RailwayViewCache } from "./billing/railway-cache-store";
import { DashboardController } from "./dashboard/dashboard.controller";
import { DashboardService } from "./dashboard/dashboard.service";
import { DatabaseLifecycle } from "./database/database-lifecycle";
import { CatalogueService } from "./inventory/catalogue.service";
import { InventoryController } from "./inventory/inventory.controller";
import { ItemImportController } from "./inventory/item-import.controller";
import { ItemImportService } from "./inventory/item-import.service";
import { InvoicesController } from "./purchasing/invoices.controller";
import { InvoicesService } from "./purchasing/invoices.service";
import { PurchasingController } from "./purchasing/purchasing.controller";
import { PurchasingService } from "./purchasing/purchasing.service";
import { ReportsController } from "./reports/reports.controller";
import { ReportsService } from "./reports/reports.service";
import { StocktakeController } from "./stocktake/stocktake.controller";
import { StocktakeService } from "./stocktake/stocktake.service";
import { VansController } from "./vans/vans.controller";
import { VansService } from "./vans/vans.service";
import { AlertsController } from "./alerts/alerts.controller";
import { AlertsService } from "./alerts/alerts.service";
import { JobStockService } from "./inventory/job-stock.service";
import { StockService } from "./inventory/stock.service";
import { IssuesController } from "./issues/issues.controller";
import { IssuesService } from "./issues/issues.service";
import { JobsController } from "./jobs/jobs.controller";
import { JobsService } from "./jobs/jobs.service";
import { StockRequestsController } from "./requests/requests.controller";
import { StockRequestsService } from "./requests/requests.service";
import { SystemController } from "./system/system.controller";
import { SYSTEM_TOKENS } from "./system/system.tokens";
import { resolveLogLevels } from "./system/log-level";
import { UsersController } from "./users/users.controller";
import { UsersService } from "./users/users.service";
import { LocationsController } from "./locations/locations.controller";
import { LocationsService } from "./locations/locations.service";
import { PhotosService } from "./media/photos.service";
import {
  isStockCaptureEnabled,
  loadStockCaptureConfiguration,
  type StockCaptureConfiguration,
} from "./stock-capture/capture-configuration";
import { StockCaptureController } from "./stock-capture/stock-capture.controller";
import { StockCaptureService } from "./stock-capture/stock-capture.service";
import { McpActivityController } from "./integrations/mcp/mcp-activity.controller";
import { McpActivityService } from "./integrations/mcp/mcp-activity.service";
import { McpController } from "./integrations/mcp/mcp.controller";
import { McpAuditService } from "./integrations/mcp/mcp-audit.service";
import {
  isMcpEnabled,
  loadMcpConfiguration,
  type McpConfiguration,
} from "./integrations/mcp/mcp-configuration";
import { McpToolExecutor } from "./integrations/mcp/mcp-tool-executor";
import { McpReconciliationJob } from "./integrations/mcp/mcp-reconciliation";
import { McpRateLimiter } from "./integrations/mcp/mcp-rate-limiter";
import { OAuthAuthorizationRequestSweeper } from "./integrations/mcp/oauth-authorization-request-sweeper";
import { OAuthController } from "./integrations/mcp/oauth.controller";
import { OAuthService } from "./integrations/mcp/oauth.service";

type Database = Kysely<StockControlDatabase>;

const providers: Provider[] = [
  {
    provide: SYSTEM_TOKENS.correlationContext,
    useFactory: () => new CorrelationContext(),
  },
  {
    provide: SYSTEM_TOKENS.logger,
    useFactory: (context: CorrelationContext) => {
      const logger = new StructuredLogger(context, "stockcontrol-api");
      logger.setLogLevels(resolveLogLevels(process.env["LOG_LEVEL"]));
      return logger;
    },
    inject: [SYSTEM_TOKENS.correlationContext],
  },
  {
    provide: SYSTEM_TOKENS.clock,
    useFactory: () => new SystemClock(),
  },
  {
    provide: SYSTEM_TOKENS.readinessRegistry,
    useFactory: () => new ReadinessRegistry(),
  },
  {
    provide: SYSTEM_TOKENS.database,
    useFactory: () => createRuntimeDatabase(loadRuntimeDatabaseConfiguration()),
  },
  {
    provide: SYSTEM_TOKENS.databaseLifecycle,
    useFactory: (database: Database) => new DatabaseLifecycle(database),
    inject: [SYSTEM_TOKENS.database],
  },
  {
    provide: SYSTEM_TOKENS.databaseReadiness,
    useFactory: (database: Database, registry: ReadinessRegistry) => {
      const check = new PostgresReadinessCheck(database);
      registry.register(check);
      return check;
    },
    inject: [SYSTEM_TOKENS.database, SYSTEM_TOKENS.readinessRegistry],
  },
  {
    provide: SYSTEM_TOKENS.versionProvider,
    useFactory: () => new EnvironmentVersionProvider("stockcontrol-api", process.env),
  },
  {
    provide: SYSTEM_TOKENS.getLiveness,
    useFactory: (clock: Clock) => new GetLiveness(clock),
    inject: [SYSTEM_TOKENS.clock],
  },
  {
    provide: SYSTEM_TOKENS.getReadiness,
    useFactory: (clock: Clock, checks: ReadinessChecks) => new GetReadiness(clock, checks),
    inject: [SYSTEM_TOKENS.clock, SYSTEM_TOKENS.readinessRegistry],
  },
  {
    provide: SYSTEM_TOKENS.getVersion,
    useFactory: (versionProvider: VersionInformationProvider) => new GetVersion(versionProvider),
    inject: [SYSTEM_TOKENS.versionProvider],
  },
  {
    provide: API_TOKENS.sessionService,
    useFactory: (database: Database) => new SessionService(database),
    inject: [SYSTEM_TOKENS.database],
  },
  {
    provide: API_TOKENS.activityRecorder,
    useFactory: (database: Database, logger: StructuredLogger) =>
      new ActivityRecorder(database, logger),
    inject: [SYSTEM_TOKENS.database, SYSTEM_TOKENS.logger],
  },
  {
    provide: API_TOKENS.activityLogService,
    useFactory: (database: Database) => new ActivityLogService(database),
    inject: [SYSTEM_TOKENS.database],
  },
  {
    provide: API_TOKENS.usageStatisticsService,
    useFactory: (database: Database) => new UsageStatisticsService(database),
    inject: [SYSTEM_TOKENS.database],
  },
  {
    /* Global, so a route added tomorrow is recorded without anybody remembering to. */
    provide: APP_INTERCEPTOR,
    useFactory: (recorder: ActivityRecorder) => new AuditInterceptor(recorder),
    inject: [API_TOKENS.activityRecorder],
  },
  {
    provide: API_TOKENS.signInRateLimiter,
    useFactory: () => new SignInRateLimiter(),
  },
  {
    /*
     * Resolved once at startup so the origin is validated while the process is
     * still starting, and so the guard and the cookie cannot disagree about
     * which origin this deployment serves.
     */
    provide: API_TOKENS.publicAppOrigin,
    useFactory: () => loadPublicAppOrigin(),
  },
  {
    provide: API_TOKENS.expiredSessionSweeper,
    useFactory: (sessions: SessionService, logger: StructuredLogger) =>
      new ExpiredSessionSweeper(sessions, logger),
    inject: [API_TOKENS.sessionService, SYSTEM_TOKENS.logger],
  },
  {
    provide: API_TOKENS.stockService,
    useFactory: (database: Database) => new StockService(database),
    inject: [SYSTEM_TOKENS.database],
  },
  {
    provide: API_TOKENS.alertsService,
    useFactory: (database: Database) => new AlertsService(database),
    inject: [SYSTEM_TOKENS.database],
  },
  {
    provide: API_TOKENS.jobStockService,
    useFactory: (database: Database, stock: StockService) => new JobStockService(database, stock),
    inject: [SYSTEM_TOKENS.database, API_TOKENS.stockService],
  },
  {
    provide: API_TOKENS.catalogueService,
    useFactory: (database: Database, photos: PhotosService) =>
      new CatalogueService(database, photos),
    inject: [SYSTEM_TOKENS.database, API_TOKENS.photosService],
  },
  {
    provide: API_TOKENS.itemImportService,
    useFactory: (database: Database, stock: StockService) => new ItemImportService(database, stock),
    inject: [SYSTEM_TOKENS.database, API_TOKENS.stockService],
  },
  {
    provide: API_TOKENS.vansService,
    useFactory: (database: Database) => new VansService(database),
    inject: [SYSTEM_TOKENS.database],
  },
  {
    provide: API_TOKENS.stocktakeService,
    useFactory: (database: Database) => new StocktakeService(database),
    inject: [SYSTEM_TOKENS.database],
  },
  {
    provide: API_TOKENS.purchasingService,
    useFactory: (database: Database) => new PurchasingService(database),
    inject: [SYSTEM_TOKENS.database],
  },
  {
    provide: API_TOKENS.invoicesService,
    useFactory: (database: Database, gateway: AiGateway) => new InvoicesService(database, gateway),
    inject: [SYSTEM_TOKENS.database, API_TOKENS.aiGateway],
  },
  {
    provide: API_TOKENS.reportsService,
    useFactory: (database: Database, purchasing: PurchasingService) =>
      new ReportsService(database, purchasing),
    inject: [SYSTEM_TOKENS.database, API_TOKENS.purchasingService],
  },
  {
    provide: API_TOKENS.jobsService,
    useFactory: (database: Database) => new JobsService(database),
    inject: [SYSTEM_TOKENS.database],
  },
  {
    provide: API_TOKENS.issuesService,
    useFactory: (logger: StructuredLogger) =>
      new IssuesService(process.env, globalThis.fetch.bind(globalThis), undefined, logger),
    inject: [SYSTEM_TOKENS.logger],
  },
  {
    provide: API_TOKENS.usersService,
    useFactory: (database: Database, sessions: SessionService, photos: PhotosService) =>
      new UsersService(database, sessions, photos),
    inject: [SYSTEM_TOKENS.database, API_TOKENS.sessionService, API_TOKENS.photosService],
  },
  {
    provide: API_TOKENS.dashboardService,
    useFactory: (database: Database, jobs: JobsService) => new DashboardService(database, jobs),
    inject: [SYSTEM_TOKENS.database, API_TOKENS.jobsService],
  },
  {
    provide: API_TOKENS.stockRequestsService,
    useFactory: (database: Database, stock: StockService) =>
      new StockRequestsService(database, stock),
    inject: [SYSTEM_TOKENS.database, API_TOKENS.stockService],
  },
  {
    provide: API_TOKENS.locationsService,
    useFactory: (database: Database) => new LocationsService(database),
    inject: [SYSTEM_TOKENS.database],
  },
  {
    provide: API_TOKENS.photosService,
    useFactory: (database: Database) => new PhotosService(database),
    inject: [SYSTEM_TOKENS.database],
  },
  {
    provide: API_TOKENS.billingService,
    useFactory: (database: Database, logger: StructuredLogger) => {
      const billing = BillingService.forConfiguration(
        loadBillingConfiguration(),
        new AiUsageReader(database),
        logger,
        { days: new RailwayDayStore(database), view: new RailwayViewCache(database) },
      );
      // Not awaited: start-up must not wait on another company's server.
      void billing.warm();
      return billing;
    },
    inject: [SYSTEM_TOKENS.database, SYSTEM_TOKENS.logger],
  },
  {
    /*
     * Read once at startup so a half-set AI_API_URL / AI_API_KEY / AI_MODEL stops
     * the process here, with a message naming what is missing, instead of
     * leaving an installation whose AI buttons silently never appear. With none
     * of the three set there is no client and every AI route says so.
     */
    provide: API_TOKENS.aiGateway,
    useFactory: (database: Database, logger: StructuredLogger) => {
      const configuration = loadAiConfiguration();
      return new AiGateway(
        configuration === undefined
          ? undefined
          : new AiClient(configuration, createKyselyAiUsageLedger(database), {
              log: (entry) => {
                logger.warn(entry);
              },
            }),
        undefined,
        loadAiPersonLimits().assistant,
      );
    },
    inject: [SYSTEM_TOKENS.database, SYSTEM_TOKENS.logger],
  },
  {
    provide: API_TOKENS.assistantService,
    useFactory: (
      database: Database,
      gateway: AiGateway,
      dashboard: DashboardService,
      catalogue: CatalogueService,
      stock: StockService,
      jobs: JobsService,
      requests: StockRequestsService,
      locations: LocationsService,
      users: UsersService,
    ) =>
      new AssistantService(database, gateway, {
        database,
        dashboard,
        catalogue,
        stock,
        jobs,
        requests,
        locations,
        users,
      }),
    inject: [
      SYSTEM_TOKENS.database,
      API_TOKENS.aiGateway,
      API_TOKENS.dashboardService,
      API_TOKENS.catalogueService,
      API_TOKENS.stockService,
      API_TOKENS.jobsService,
      API_TOKENS.stockRequestsService,
      API_TOKENS.locationsService,
      API_TOKENS.usersService,
    ],
  },
  {
    /*
     * Run the browser-origin check before authentication. Sign-in and sign-out
     * are public routes, but they still mutate authentication state.
     */
    provide: APP_GUARD,
    useFactory: (allowedOrigin: string | null, reflector: Reflector) =>
      new RequestOriginGuard(allowedOrigin, reflector),
    inject: [API_TOKENS.publicAppOrigin, Reflector],
  },
  {
    /*
     * Registered globally so a new route is authenticated by default. A handler
     * opts out explicitly with the Public decorator, which is visible in review.
     */
    provide: APP_GUARD,
    useFactory: (sessions: SessionService, reflector: Reflector) =>
      new AuthenticationGuard(sessions, reflector),
    inject: [API_TOKENS.sessionService, Reflector],
  },
];

/*
 * Assisted stock capture stays off an existing deployment until this is set.
 * Both the provider and the controller are conditional, not only the route
 * list: `loadStockCaptureConfiguration` validates several numbers, and
 * letting it run unconditionally on every boot would mean a typo in a
 * setting nobody is using yet could take an otherwise-healthy API down.
 */
const stockCaptureEnabled = isStockCaptureEnabled();
const mcpEnabled = isMcpEnabled();

const stockCaptureProviders: Provider[] = stockCaptureEnabled
  ? [
      {
        provide: API_TOKENS.stockCaptureConfiguration,
        useFactory: () => loadStockCaptureConfiguration(),
      },
      {
        provide: API_TOKENS.stockCaptureService,
        useFactory: (database: Database, configuration: StockCaptureConfiguration) =>
          new StockCaptureService(
            database,
            configuration,
            undefined,
            undefined,
            loadAiPersonLimits().identify,
          ),
        inject: [SYSTEM_TOKENS.database, API_TOKENS.stockCaptureConfiguration],
      },
    ]
  : [];

const mcpProviders: Provider[] = mcpEnabled
  ? [
      {
        provide: API_TOKENS.mcpConfiguration,
        useFactory: (): McpConfiguration => loadMcpConfiguration(),
      },
      {
        provide: API_TOKENS.mcpAuditService,
        useFactory: (database: Database) => new McpAuditService(database),
        inject: [SYSTEM_TOKENS.database],
      },
      {
        provide: API_TOKENS.mcpOAuthService,
        useFactory: (database: Database, configuration: McpConfiguration) =>
          new OAuthService(database, configuration),
        inject: [SYSTEM_TOKENS.database, API_TOKENS.mcpConfiguration],
      },
      {
        provide: API_TOKENS.mcpActivityService,
        useFactory: (database: Database, oauth: OAuthService) =>
          new McpActivityService(database, oauth),
        inject: [SYSTEM_TOKENS.database, API_TOKENS.mcpOAuthService],
      },
      {
        provide: API_TOKENS.mcpReconciliationJob,
        useFactory: (
          database: Database,
          audit: McpAuditService,
          configuration: McpConfiguration,
          logger: StructuredLogger,
          executor: McpToolExecutor,
        ) =>
          new McpReconciliationJob(
            database,
            audit,
            () => new Date(),
            configuration.abandonedCallSeconds,
            logger,
            configuration.enabled,
            (callId) => executor.isInFlight(callId),
          ),
        inject: [
          SYSTEM_TOKENS.database,
          API_TOKENS.mcpAuditService,
          API_TOKENS.mcpConfiguration,
          SYSTEM_TOKENS.logger,
          API_TOKENS.mcpToolExecutor,
        ],
      },
      {
        provide: API_TOKENS.mcpToolExecutor,
        useFactory: (
          database: Database,
          audit: McpAuditService,
          oauth: OAuthService,
          configuration: McpConfiguration,
          dashboard: DashboardService,
          catalogue: CatalogueService,
          stock: StockService,
          jobs: JobsService,
          requests: StockRequestsService,
          locations: LocationsService,
          users: UsersService,
          photos: PhotosService,
          mcpActivity: McpActivityService,
          correlation: CorrelationContext,
          logger: StructuredLogger,
          rateLimiter: McpRateLimiter,
        ) =>
          new McpToolExecutor({
            database,
            audit,
            oauth,
            configuration,
            dashboard,
            catalogue,
            stock,
            jobs,
            requests,
            locations,
            users,
            photos,
            mcpActivity,
            correlation,
            logger,
            rateLimiter,
          }),
        inject: [
          SYSTEM_TOKENS.database,
          API_TOKENS.mcpAuditService,
          API_TOKENS.mcpOAuthService,
          API_TOKENS.mcpConfiguration,
          API_TOKENS.dashboardService,
          API_TOKENS.catalogueService,
          API_TOKENS.stockService,
          API_TOKENS.jobsService,
          API_TOKENS.stockRequestsService,
          API_TOKENS.locationsService,
          API_TOKENS.usersService,
          API_TOKENS.photosService,
          API_TOKENS.mcpActivityService,
          SYSTEM_TOKENS.correlationContext,
          SYSTEM_TOKENS.logger,
          API_TOKENS.mcpRateLimiter,
        ],
      },
      {
        provide: API_TOKENS.mcpRateLimiter,
        useFactory: () => new McpRateLimiter(),
      },
      {
        provide: API_TOKENS.mcpAuthorizationRequestSweeper,
        useFactory: (oauth: OAuthService, logger: StructuredLogger) =>
          new OAuthAuthorizationRequestSweeper(oauth, logger),
        inject: [API_TOKENS.mcpOAuthService, SYSTEM_TOKENS.logger],
      },
    ]
  : [];

@Module({
  controllers: [
    SystemController,
    AuthController,
    DashboardController,
    BillingController,
    ActivityLogController,
    UsageStatisticsController,
    InventoryController,
    ItemImportController,
    JobsController,
    AlertsController,
    VansController,
    StocktakeController,
    PurchasingController,
    InvoicesController,
    ReportsController,
    IssuesController,
    StockRequestsController,
    UsersController,
    LocationsController,
    AiController,
    AssistantController,
    ...(stockCaptureEnabled ? [StockCaptureController] : []),
    ...(mcpEnabled ? [OAuthController, McpController, McpActivityController] : []),
  ],
  providers: [...providers, ...stockCaptureProviders, ...mcpProviders],
})
export class AppModule {}

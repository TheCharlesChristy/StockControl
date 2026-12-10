import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@stockcontrol/contracts": path.resolve(
        import.meta.dirname,
        "../../packages/contracts/src/index.ts",
      ),
      "@stockcontrol/module-locations": path.resolve(
        import.meta.dirname,
        "../../packages/modules/locations/src/index.ts",
      ),
      "@stockcontrol/module-stock-capture": path.resolve(
        import.meta.dirname,
        "../../packages/modules/stock-capture/src/index.ts",
      ),
      "@stockcontrol/module-system": path.resolve(
        import.meta.dirname,
        "../../packages/modules/system/src/index.ts",
      ),
      "@stockcontrol/platform": path.resolve(
        import.meta.dirname,
        "../../packages/platform/core/src/index.ts",
      ),
      "@stockcontrol/platform-ai": path.resolve(
        import.meta.dirname,
        "../../packages/platform/ai/src/index.ts",
      ),
      "@stockcontrol/platform-database": path.resolve(
        import.meta.dirname,
        "../../packages/platform/database/src/index.ts",
      ),
    },
  },
  test: {
    environment: "node",
    include: ["test/**/*.spec.ts"],
    /* Real-database suites run from vitest.integration.config.ts. */
    exclude: ["test/**/*.db.spec.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary", "lcov"],
      include: ["src/**/*.ts"],
      exclude: [
        // Process entry points: argument-free scripts whose logic lives
        // elsewhere (the seed's simulation is covered through
        // src/seed/simulate.ts).
        "src/main.ts",
        "src/seed/seed.ts",
        // The staging demo command drives a running API over HTTP, so it is
        // proved by running it (docs/operations/demo-data.md); its guard,
        // which decides where it may run, has a unit test.
        "src/seed/demo-data.ts",
        "src/seed/demo-client.ts",
        "src/seed/demo-invoice-image.ts",
        // Transaction-scoped writers: locking, advisory-lock serialisation
        // and rollback-on-error only mean something against a real
        // PostgreSQL — test:integration proves them (stock-capture-commit.db
        // .spec.ts in particular), a mocked query builder would only assert
        // the SQL they write.
        "src/inventory/catalogue-writer.ts",
        "src/inventory/stock-writer.ts",
        // Same reasoning: undo, put-back and finishing a job are several
        // locked writes in one transaction, and what matters (a second undo
        // refused by the unique index, a finish that rolls back whole) is
        // what PostgreSQL does. test/job-stock.db.spec.ts proves it, and the
        // rules themselves are unit-tested in stock/operations.ts.
        "src/inventory/job-stock.service.ts",
        // Raises alerts inside the caller's transaction after a stock change;
        // test/alerts.db.spec.ts proves who is told and who is not.
        "src/persistence/alerts-store.ts",
        // Purchasing and reports are queries and locked writes: receiving
        // against an order must book stock, move a price and refuse a second
        // receipt in one transaction, and a report is a sum over the ledger.
        // test/purchasing.db.spec.ts and test/reports.db.spec.ts prove those
        // against PostgreSQL, including two receipts racing; a mocked query
        // builder would only repeat the SQL. The pack-rounding rule is pure
        // and unit-tested on its own.
        "src/purchasing/purchasing.service.ts",
        // A stocktake is locked writes and balance comparisons: a count that
        // refuses a part booked after it was counted, posts as Adjust lines in
        // one transaction or not at all, and never lets the counter post their
        // own count. test/stocktake.db.spec.ts proves each against PostgreSQL.
        "src/stocktake/stocktake.service.ts",
        // Invoice capture is transactional SQL plus a paid call: it refuses a
        // duplicate invoice number, never books stock or rewrites a cost, and
        // keeps the file's digest. test/invoices.db.spec.ts proves each against
        // PostgreSQL with a fake AI client and in-memory storage.
        "src/purchasing/invoices.service.ts",
        "src/reports/reports.service.ts",
        // MCP persistence services are exercised by the real-PostgreSQL
        // integration suites; their query-builder branches do not provide
        // useful signal in the unit runner's coverage report.
        "src/integrations/mcp/mcp-activity.service.ts",
        "src/integrations/mcp/mcp-audit.service.ts",
        "src/integrations/mcp/mcp-reconciliation.ts",
        // The subject access export builds one query per table from a list of
        // column names, so what it does is what PostgreSQL does with those
        // names — and the property that matters is that the list matches the
        // live schema, which only a real server can answer. test/personal-data
        // .db.spec.ts reads the catalogue and fails if a table that references
        // a user is missing from it.
        "src/users/personal-data.ts",
        "src/integrations/mcp/oauth.service.ts",
      ],
      /*
       * Ratchet floors, not targets. CI enforces these from the commit that
       * turned coverage on, so the numbers may only ever go up; 80 across the
       * board remains the goal. They read low because the controllers, services
       * and read models are exercised by test:integration and the browser
       * journey rather than by unit tests, and neither run reports into this
       * config. Raise a floor whenever a change lifts the measured value.
       */
      thresholds: {
        branches: 45,
        functions: 46,
        lines: 52,
        statements: 51,
      },
    },
  },
});

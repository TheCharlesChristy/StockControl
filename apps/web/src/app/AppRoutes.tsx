import { Suspense, lazy, useEffect, type ComponentType, type ReactElement } from "react";
import { Navigate, Route, Routes } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { CHANGE_PASSWORD_PATH, RequireAuthentication, SignedOutOnly } from "../auth/RouteGuards";
import { AccessDeniedPage, ErrorPage, LoadingPage, NotFoundPage } from "../components/RouteStates";
import { AppShell } from "../layout/AppShell";
import { LegalFrame } from "../legal/LegalFrame";
import { canAccessRoute, gatedRoutes } from "../navigation";
import { AssistantPage } from "../features/assistant/AssistantPage";
import { DashboardPage } from "../pages/DashboardPage";
import { ImportItemsPage } from "../pages/ImportItemsPage";
import { FindStockPage } from "../pages/FindStockPage";
import { InventoryPage } from "../pages/InventoryPage";
import { ItemDetailPage } from "../pages/ItemDetailPage";
import { JobDetailPage } from "../pages/JobDetailPage";
import { JobsPage } from "../pages/JobsPage";
import { BookInDeliveryPage } from "../pages/purchasing/BookInDeliveryPage";
import { InvoicePage } from "../pages/purchasing/InvoicePage";
import { PurchaseOrderPage } from "../pages/purchasing/PurchaseOrderPage";
import { PurchasingPage } from "../pages/purchasing/PurchasingPage";
import { SupplierPage } from "../pages/purchasing/SupplierPage";
import { ReportPage } from "../pages/reports/ReportPage";
import { ReportsPage } from "../pages/reports/ReportsPage";
import { VanDetailPage } from "../pages/VanDetailPage";
import { StocktakePage } from "../pages/StocktakePage";
import { StocktakesPage } from "../pages/stocktake/StocktakesPage";
import { VansPage } from "../pages/VansPage";
import { RequestsPage } from "../pages/RequestsPage";
import { ChangePasswordPage } from "../pages/ChangePasswordPage";
import { ProfilePage } from "../pages/ProfilePage";
import { AccessibilityPage } from "../pages/AccessibilityPage";
import { CookiePolicyPage } from "../pages/CookiePolicyPage";
import { LegalHubPage } from "../pages/LegalHubPage";
import { PrivacyNoticePage } from "../pages/PrivacyNoticePage";
import { SubprocessorsPage } from "../pages/SubprocessorsPage";
import { TermsPage } from "../pages/TermsPage";
import { SignInPage } from "../pages/SignInPage";
import { TransactionsPage } from "../pages/TransactionsPage";
import {
  ActivityLogOnly,
  ActivityPage,
  ChatGptActivityOnly,
  UsageStatisticsOnly,
  RedirectKeepingQuery,
} from "../pages/ActivityPage";
import { AuditTab } from "../pages/activity-log/AuditTab";
import { SecurityTab } from "../pages/activity-log/SecurityTab";
import { UsageStatisticsTab } from "../pages/activity-log/UsageStatisticsTab";
import { UsageTab } from "../pages/activity-log/UsageTab";
import { UsageProvider } from "../usage/UsageProvider";
import { McpActivityPage } from "../pages/McpActivityPage";
import { UserDetailPage } from "../pages/UserDetailPage";
import { UsersPage } from "../pages/UsersPage";
import { RouteErrorBoundary } from "./ErrorBoundaries";
import {
  ACCESSIBILITY_PATH,
  COOKIES_PATH,
  LEGAL_PATH,
  PRIVACY_PATH,
  SUBPROCESSORS_PATH,
  TERMS_PATH,
} from "./paths";
import { RouteTransitionManager } from "./RouteTransitionManager";

/*
 * The map editor and its twenty icon modules are worth their own chunk: no other
 * screen needs them, and most sessions never open this one.
 */
const loadLocationsPage = (): Promise<{ readonly default: ComponentType }> =>
  import("../pages/LocationsPage").then((module) => ({ default: module.LocationsPage }));
const LocationsPage = lazy(loadLocationsPage);

/* Admin-only and rarely opened, so it stays out of everyone else's first load. */
const loadBillingPage = (): Promise<{ readonly default: ComponentType }> =>
  import("../pages/BillingPage").then((module) => ({ default: module.BillingPage }));
const BillingPage = lazy(loadBillingPage);

/* No other screen needs the camera/barcode/upload machinery this pulls in. */
const loadGoodsInPage = (): Promise<{ readonly default: ComponentType }> =>
  import("../features/stock-capture/GoodsInPage").then((module) => ({
    default: module.GoodsInPage,
  }));
const GoodsInPage = lazy(loadGoodsInPage);

/**
 * Fetches the separate screens once the browser is idle after sign-in, so the
 * first tap on Map or Goods in does not wait on a download. Only the ones this
 * person may open, and never ahead of anything they are actually waiting for.
 */
function PreloadScreens(): null {
  const { user, features } = useAuth();

  useEffect(() => {
    if (user === null) {
      return undefined;
    }

    const wanted = [
      loadLocationsPage,
      ...gatedRoutes
        .filter((item) => canAccessRoute(user, item, features))
        .flatMap((item) =>
          item.path === "/billing"
            ? [loadBillingPage]
            : item.path === "/stock-capture"
              ? [loadGoodsInPage]
              : [],
        ),
    ];
    const start = (): void => {
      for (const load of wanted) {
        /* A failed warm-up is not an error: the screen fetches again when opened. */
        load().catch(() => undefined);
      }
    };

    if (typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(start, { timeout: 4000 });

      return (): void => {
        window.cancelIdleCallback(handle);
      };
    }

    const timer = window.setTimeout(start, 2000);

    return (): void => {
      window.clearTimeout(timer);
    };
  }, [user, features]);

  return null;
}

interface GuardedProps {
  readonly path: string;
  readonly children: ReactElement;
}

/**
 * Keeps a route's visibility and its navigation entry in step. The server
 * checks the same rule again on every request it serves.
 */
function Guarded({ path, children }: GuardedProps): ReactElement | null {
  const { user, features } = useAuth();
  const item = gatedRoutes.find((candidate) => candidate.path === path);

  if (user === null) {
    return null;
  }

  if (item !== undefined && !canAccessRoute(user, item, features)) {
    return <AccessDeniedPage />;
  }

  return children;
}

export function AppRoutes(): ReactElement {
  return (
    <RouteErrorBoundary>
      <RouteTransitionManager />
      <PreloadScreens />
      <Routes>
        <Route
          path="/sign-in"
          element={
            <SignedOutOnly>
              <SignInPage />
            </SignedOutOnly>
          }
        />

        {/*
          Outside the authentication guard on purpose. Somebody who has just
          been given an account, or who is deciding whether to accept one,
          has to be able to read what will be recorded about them before they
          are inside. A signed-in person reads them inside the app, so the
          frame decides which chrome to wear; the guard is not involved.
        */}
        <Route element={<LegalFrame />}>
          <Route path={LEGAL_PATH} element={<LegalHubPage />} />
          <Route path={PRIVACY_PATH} element={<PrivacyNoticePage />} />
          <Route path={COOKIES_PATH} element={<CookiePolicyPage />} />
          <Route path={TERMS_PATH} element={<TermsPage />} />
          <Route path={SUBPROCESSORS_PATH} element={<SubprocessorsPage />} />
          <Route path={ACCESSIBILITY_PATH} element={<AccessibilityPage />} />
        </Route>

        <Route element={<RequireAuthentication />}>
          <Route
            element={
              <UsageProvider>
                <AppShell />
              </UsageProvider>
            }
          >
            <Route index element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            {/*
             * The inventory *list* is an Office and Admin section, but an item's
             * own page is not: it is where a QR code lands, and every role needs
             * it. Only routes with a navigation entry are role-guarded.
             */}
            <Route
              path="/inventory"
              element={
                <Guarded path="/inventory">
                  <InventoryPage />
                </Guarded>
              }
            />
            <Route
              path="/inventory/import"
              element={
                <Guarded path="/inventory">
                  <ImportItemsPage />
                </Guarded>
              }
            />
            <Route path="/inventory/:itemId" element={<ItemDetailPage />} />
            <Route
              path="/book-in"
              element={
                <Guarded path="/book-in">
                  <BookInDeliveryPage />
                </Guarded>
              }
            />
            <Route
              path="/stock-capture"
              element={
                <Guarded path="/stock-capture">
                  <Suspense fallback={<LoadingPage />}>
                    <GoodsInPage />
                  </Suspense>
                </Guarded>
              }
            />
            <Route
              path="/assistant"
              element={
                <Guarded path="/assistant">
                  <AssistantPage />
                </Guarded>
              }
            />
            <Route path="/ai" element={<Navigate to="/assistant" replace />} />
            <Route path="/stock" element={<FindStockPage />} />
            <Route path="/jobs" element={<JobsPage />} />
            <Route path="/jobs/:jobId" element={<JobDetailPage />} />
            <Route path="/stocktakes" element={<StocktakesPage />} />
            <Route path="/stocktakes/:stocktakeId" element={<StocktakePage />} />
            <Route path="/vans" element={<VansPage />} />
            <Route path="/vans/:vanId" element={<VanDetailPage />} />
            <Route
              path="/purchasing"
              element={
                <Guarded path="/purchasing">
                  <PurchasingPage />
                </Guarded>
              }
            />
            <Route
              path="/purchasing/orders/:orderId"
              element={
                <Guarded path="/purchasing">
                  <PurchaseOrderPage />
                </Guarded>
              }
            />
            <Route
              path="/purchasing/invoices/:invoiceId"
              element={
                <Guarded path="/purchasing">
                  <InvoicePage />
                </Guarded>
              }
            />
            <Route
              path="/purchasing/suppliers/:supplierId"
              element={
                <Guarded path="/purchasing">
                  <SupplierPage />
                </Guarded>
              }
            />
            <Route
              path="/reports"
              element={
                <Guarded path="/reports">
                  <ReportsPage />
                </Guarded>
              }
            />
            <Route
              path="/reports/:reportId"
              element={
                <Guarded path="/reports">
                  <ReportPage />
                </Guarded>
              }
            />
            <Route
              path="/requests"
              element={
                <Guarded path="/requests">
                  <RequestsPage />
                </Guarded>
              }
            />
            <Route path="/activity" element={<ActivityPage />}>
              <Route index element={<TransactionsPage />} />
              <Route
                path="chatgpt"
                element={
                  <ChatGptActivityOnly>
                    <McpActivityPage />
                  </ChatGptActivityOnly>
                }
              />
              <Route
                path="security"
                element={
                  <ActivityLogOnly>
                    <SecurityTab />
                  </ActivityLogOnly>
                }
              />
              <Route
                path="audit"
                element={
                  <ActivityLogOnly>
                    <AuditTab />
                  </ActivityLogOnly>
                }
              />
              <Route
                path="usage"
                element={
                  <ActivityLogOnly>
                    <UsageTab />
                  </ActivityLogOnly>
                }
              />
              <Route
                path="usage-statistics"
                element={
                  <UsageStatisticsOnly>
                    <UsageStatisticsTab />
                  </UsageStatisticsOnly>
                }
              />
            </Route>
            <Route path="/transactions" element={<RedirectKeepingQuery to="/activity" />} />
            <Route path="/mcp-activity" element={<RedirectKeepingQuery to="/activity/chatgpt" />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path={CHANGE_PASSWORD_PATH} element={<ChangePasswordPage />} />
            <Route
              path="/locations"
              element={
                <Suspense fallback={<LoadingPage />}>
                  <LocationsPage />
                </Suspense>
              }
            />
            <Route
              path="/team"
              element={
                <Guarded path="/team">
                  <UsersPage />
                </Guarded>
              }
            />
            <Route
              path="/team/:userId"
              element={
                <Guarded path="/team">
                  <UserDetailPage />
                </Guarded>
              }
            />
            <Route
              path="/billing"
              element={
                <Guarded path="/billing">
                  <Suspense fallback={<LoadingPage />}>
                    <BillingPage />
                  </Suspense>
                </Guarded>
              }
            />
            <Route path="/loading" element={<LoadingPage />} />
            <Route path="/error" element={<ErrorPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Routes>
    </RouteErrorBoundary>
  );
}

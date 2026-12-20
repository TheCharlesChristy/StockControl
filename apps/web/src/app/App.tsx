import { CssBaseline, GlobalStyles, ThemeProvider } from "@mui/material";
import { useState, type ReactElement, type ReactNode } from "react";
import { BrowserRouter } from "react-router-dom";

import type { ApiClient } from "../api/ApiClient";
import { ApiProvider } from "../api/ApiContext";
import { AuthProvider } from "../auth/AuthContext";
import type { AuthClient } from "../auth/auth-types";
import type { OfflineEngine } from "../offline/engine";
import { createOfflineApp } from "../offline/offline-clients";
import { OfflineProvider } from "../offline/OfflineContext";
import { stockControlTheme } from "../theme";
import { AppRoutes } from "./AppRoutes";
import { ApplicationErrorBoundary } from "./ErrorBoundaries";

/**
 * Printing an item page should produce a label, not a screenshot of the app.
 * Printing an item page shows only its dedicated label block.
 *
 * A page carrying `.print-report` (a report, a purchase order, a job's costing)
 * is the opposite: it prints as itself, without the menu and without buttons,
 * because a stockroom prints those to file or to hand to somebody. The label
 * rule is scoped to pages that have a label, so the two do not fight.
 */
const printStyles = (
  <GlobalStyles
    styles={{
      "@media print": {
        "header, nav, .no-print, .MuiAppBar-root, .MuiDrawer-root": { display: "none !important" },
        "body:has(.print-label) *": { visibility: "hidden !important" },
        "body:has(.print-report) .MuiButton-root, body:has(.print-report) .MuiIconButton-root": {
          display: "none !important",
        },
        "body:has(.print-report) .MuiPaper-root": { boxShadow: "none !important" },
        ".print-label, .print-label *": { visibility: "visible !important" },
        main: { paddingTop: "0 !important", marginLeft: "0 !important" },
        ".print-only": { display: "block !important" },
        "main > div": {
          maxWidth: "none !important",
          padding: "0 !important",
        },
        ".print-label": {
          border: "none !important",
          boxShadow: "none !important",
          position: "absolute",
          top: "5mm",
          left: "50%",
          transform: "translateX(-50%)",
          margin: "0 !important",
          padding: "1.5mm !important",
          width: "48mm !important",
          maxWidth: "48mm !important",
          textAlign: "center",
        },
        ".print-label .print-name": {
          margin: 0,
          fontSize: "8pt",
          fontWeight: 600,
          lineHeight: 1.15,
          overflowWrap: "anywhere",
        },
        ".print-label .print-reference": {
          margin: "1mm 0 1.5mm",
          fontSize: "7pt",
          fontWeight: 700,
          lineHeight: 1.1,
          letterSpacing: "0.06em",
        },
        ".print-label .print-qr": {
          width: "44mm",
          maxWidth: "44mm",
          margin: "0 auto",
        },
        ".print-label .print-barcode": {
          width: "44mm",
          maxWidth: "44mm",
          margin: "1mm auto 0",
        },
        ".print-label .print-barcode svg": {
          height: "auto !important",
          display: "block",
        },
        body: { backgroundImage: "none !important" },
        "@page": { margin: "5mm" },
      },
    }}
  />
);

interface StockControlProvidersProps {
  readonly authClient?: AuthClient | undefined;
  readonly apiClient?: ApiClient | undefined;
  /** Present only in the real app: tests run without any of the offline machinery. */
  readonly offlineEngine?: OfflineEngine | undefined;
  readonly children: ReactNode;
}

export function StockControlProviders({
  authClient,
  apiClient,
  offlineEngine,
  children,
}: StockControlProvidersProps): ReactElement {
  return (
    <ThemeProvider theme={stockControlTheme}>
      <CssBaseline />
      {printStyles}
      <AuthProvider client={authClient}>
        <ApiProvider client={apiClient}>
          <OfflineProvider engine={offlineEngine}>{children}</OfflineProvider>
        </ApiProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export function App(): ReactElement {
  const [{ apiClient, authClient, engine }] = useState(() => createOfflineApp());

  return (
    <ApplicationErrorBoundary>
      <StockControlProviders authClient={authClient} apiClient={apiClient} offlineEngine={engine}>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </StockControlProviders>
    </ApplicationErrorBoundary>
  );
}

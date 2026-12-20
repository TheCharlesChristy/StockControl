import { Box, Button, Tab, Tabs } from "@mui/material";
import type { ReactElement } from "react";
import { Link as RouterLink, useSearchParams } from "react-router-dom";

import { PageHeader } from "../../components/DataStates";
import { InvoicesTab } from "./InvoicesTab";
import { OrdersTab } from "./OrdersTab";
import { ReorderTab } from "./ReorderTab";
import { SuppliersTab } from "./SuppliersTab";

const TABS = ["orders", "invoices", "reorder", "suppliers"] as const;
type TabName = (typeof TABS)[number];

/**
 * Orders, what to reorder, and who it comes from. The chosen tab lives in the
 * address, not in browser storage, so a link opens the right one and a reload
 * keeps it.
 */
export function PurchasingPage(): ReactElement {
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const tab: TabName = TABS.find((candidate) => candidate === requested) ?? "orders";

  return (
    <Box>
      <PageHeader
        eyebrow="Purchasing"
        title="Orders and suppliers"
        actions={
          <Button variant="contained" component={RouterLink} to="/book-in">
            Book in a delivery
          </Button>
        }
        description="Turn what is running low into draft orders, download them to send from your own email, receive deliveries into stock, and keep each supplier invoice against its order. StockControl never contacts a supplier itself."
      />
      <Tabs
        value={tab}
        onChange={(_event, next: TabName) => setParams(next === "orders" ? {} : { tab: next })}
        aria-label="Purchasing"
        variant="scrollable"
        scrollButtons="auto"
        sx={{ mb: 3, borderBottom: 1, borderColor: "divider" }}
      >
        <Tab value="orders" label="Orders" />
        <Tab value="invoices" label="Invoices" />
        <Tab value="reorder" label="Reorder" />
        <Tab value="suppliers" label="Suppliers" />
      </Tabs>
      {tab === "orders" && <OrdersTab />}
      {tab === "invoices" && <InvoicesTab />}
      {tab === "reorder" && <ReorderTab />}
      {tab === "suppliers" && <SuppliersTab />}
    </Box>
  );
}

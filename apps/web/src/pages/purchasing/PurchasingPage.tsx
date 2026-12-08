import { Box, Tab, Tabs } from "@mui/material";
import type { ReactElement } from "react";
import { useSearchParams } from "react-router-dom";

import { PageHeader } from "../../components/DataStates";
import { OrdersTab } from "./OrdersTab";
import { ReorderTab } from "./ReorderTab";
import { SuppliersTab } from "./SuppliersTab";

const TABS = ["orders", "reorder", "suppliers"] as const;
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
        description="Turn what is running low into draft orders, download them to send from your own email, and receive deliveries into stock. StockControl never contacts a supplier itself."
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
        <Tab value="reorder" label="Reorder" />
        <Tab value="suppliers" label="Suppliers" />
      </Tabs>
      {tab === "orders" && <OrdersTab />}
      {tab === "reorder" && <ReorderTab />}
      {tab === "suppliers" && <SuppliersTab />}
    </Box>
  );
}

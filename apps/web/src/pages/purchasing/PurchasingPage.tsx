import AddRounded from "@mui/icons-material/AddRounded";
import { Box, Button, Tab, Tabs } from "@mui/material";
import { useState, type ReactElement } from "react";
import { useSearchParams } from "react-router-dom";

import { PageHeader } from "../../components/DataStates";
import { BuyingOverview } from "./BuyingOverview";
import { InvoicesTab } from "./InvoicesTab";
import { NewOrderDialog } from "./NewOrderDialog";
import { OrdersTab } from "./OrdersTab";
import { ReorderTab } from "./ReorderTab";
import { SuppliersTab } from "./SuppliersTab";

const TABS = ["overview", "orders", "invoices", "reorder", "suppliers"] as const;
type TabName = (typeof TABS)[number];

/**
 * Orders, what to reorder, and who it comes from. The chosen tab lives in the
 * address, not in browser storage, so a link opens the right one and a reload
 * keeps it.
 */
export function PurchasingPage(): ReactElement {
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const requested = params.get("tab");
  const tab: TabName = TABS.find((candidate) => candidate === requested) ?? "overview";

  return (
    <Box>
      <PageHeader
        eyebrow="Buying"
        title="Buying"
        actions={
          <Button variant="contained" startIcon={<AddRounded />} onClick={() => setCreating(true)}>
            New order
          </Button>
        }
        description="See where every order is and what needs doing next. StockControl never contacts a supplier itself: you send each order from your own email."
      />
      <Tabs
        value={tab}
        onChange={(_event, next: TabName) => setParams(next === "overview" ? {} : { tab: next })}
        aria-label="Purchasing"
        variant="scrollable"
        scrollButtons="auto"
        sx={{ mb: 3, borderBottom: 1, borderColor: "divider" }}
      >
        <Tab value="overview" label="Overview" />
        <Tab value="orders" label="Orders" />
        <Tab value="invoices" label="Invoices" />
        <Tab value="reorder" label="Reorder" />
        <Tab value="suppliers" label="Suppliers" />
      </Tabs>
      {tab === "overview" && <BuyingOverview />}
      {tab === "orders" && <OrdersTab />}
      {tab === "invoices" && <InvoicesTab />}
      {tab === "reorder" && <ReorderTab />}
      {tab === "suppliers" && <SuppliersTab />}
      {creating && <NewOrderDialog onClose={() => setCreating(false)} />}
    </Box>
  );
}

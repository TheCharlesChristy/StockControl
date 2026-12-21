import AddRounded from "@mui/icons-material/AddRounded";
import { Box, Button, Tab, Tabs } from "@mui/material";
import { useState, type ReactElement } from "react";
import { useSearchParams } from "react-router-dom";

import { BuyingOverview } from "./BuyingOverview";
import { InvoicesTab } from "./InvoicesTab";
import { NewOrderDialog } from "./NewOrderDialog";
import { OrdersTab } from "./OrdersTab";
import { ReorderTab } from "./ReorderTab";
import { SuppliersTab } from "./SuppliersTab";
import { PageActions, PageTabs } from "../../layout/PageChrome";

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
      {tab !== "suppliers" && (
        <PageActions>
          <Button variant="contained" startIcon={<AddRounded />} onClick={() => setCreating(true)}>
            New order
          </Button>
        </PageActions>
      )}
      <PageTabs>
        <Tabs
          value={tab}
          onChange={(_event, next: TabName) => setParams(next === "overview" ? {} : { tab: next })}
          aria-label="Purchasing"
          variant="scrollable"
          scrollButtons="auto"
          allowScrollButtonsMobile
          sx={{ borderBottom: { xs: 1, md: 0 }, borderColor: { xs: "divider", md: "divider" } }}
        >
          <Tab value="overview" label="Board" />
          <Tab value="orders" label="Orders" />
          <Tab value="invoices" label="Invoices" />
          <Tab value="reorder" label="Reorder" />
          <Tab value="suppliers" label="Suppliers" />
        </Tabs>
      </PageTabs>
      {tab === "overview" && <BuyingOverview />}
      {tab === "orders" && <OrdersTab />}
      {tab === "invoices" && <InvoicesTab />}
      {tab === "reorder" && <ReorderTab />}
      {tab === "suppliers" && <SuppliersTab />}
      {creating && <NewOrderDialog onClose={() => setCreating(false)} />}
    </Box>
  );
}

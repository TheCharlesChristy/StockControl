import type { Role } from "./settings.js";

/**
 * One screen the sweep opens. Anything it can say about the screen is
 * optional, and everything it says is checked: a screen that loads but shows
 * the wrong page is a failure, not a pass.
 */
export interface Visit {
  /** What the report calls it. */
  readonly label: string;
  readonly path: string;
  /** The page title before " · StockControl". */
  readonly title?: string;
  /** A heading that must be on the screen. */
  readonly heading?: string | RegExp;
  /** The role is not allowed here, so the "Access restricted" page is the pass. */
  readonly refused?: boolean;
  /**
   * Opens a record from this list screen as well, by the address of its link.
   * `all` opens up to that many links instead of the first.
   */
  readonly open?: { readonly label: string; readonly link: RegExp; readonly all?: number };
  /** The role is sent somewhere else (a tab it may not have), and this is where it must land. */
  readonly redirectsTo?: string;
  /** The page may legitimately be switched off on a copy (such as Goods in). */
  readonly mayBeSwitchedOff?: boolean;
}

const legal: Visit[] = [
  { label: "Privacy and legal hub", path: "/legal", title: "Privacy and legal" },
  { label: "Privacy notice", path: "/privacy", title: "Privacy notice" },
  { label: "Cookie policy", path: "/cookies", title: "Cookie policy" },
  { label: "Terms of use", path: "/terms", title: "Terms of use" },
  { label: "Sub-processors", path: "/subprocessors", title: "Sub-processors" },
  { label: "Accessibility statement", path: "/accessibility", title: "Accessibility" },
];

const yours: Visit[] = [
  { label: "Profile", path: "/profile", title: "Profile", heading: "Profile" },
  {
    label: "Change password page (nothing submitted)",
    path: "/change-password",
    title: "Change password",
  },
  ...legal,
  { label: "A page that does not exist", path: "/not-a-real-page", title: "Page not found" },
];

const office: Visit[] = [
  { label: "Overview", path: "/dashboard", title: "Overview", heading: /Good to see you/ },
  {
    label: "Inventory",
    path: "/inventory",
    title: "Inventory",
    heading: "What you have, and where",
    open: { label: "An item's page", link: /^\/inventory\/[0-9a-f-]{36}$/ },
  },
  { label: "Import items", path: "/inventory/import", heading: "Import your parts list" },
  {
    label: "Book in a delivery",
    path: "/book-in",
    title: "Book in a delivery",
    heading: "Book in a delivery",
  },
  {
    label: "Goods in",
    path: "/stock-capture",
    title: "Goods in",
    mayBeSwitchedOff: true,
  },
  { label: "Assistant", path: "/assistant", title: "Assistant", heading: "Assistant" },
  {
    label: "Jobs",
    path: "/jobs",
    title: "Jobs",
    heading: "Jobs and their stock",
    open: { label: "A job's page", link: /^\/jobs\/[0-9a-f-]{36}$/ },
  },
  {
    label: "Stock requests",
    path: "/requests",
    title: "Stock requests",
    heading: "Requests from the team",
  },
  {
    label: "Locations map",
    path: "/locations",
    title: "Locations",
  },
  {
    label: "Vans",
    path: "/vans",
    title: "Vans",
    heading: "Vans and their stock",
    open: { label: "A van's page", link: /^\/vans\/[0-9a-f-]{36}$/ },
  },
  {
    label: "Stock counts",
    path: "/stocktakes",
    title: "Stock counts",
    heading: "Count a store or a van",
    open: { label: "A stock count", link: /^\/stocktakes\/[0-9a-f-]{36}$/ },
  },
  {
    label: "Purchasing: orders",
    path: "/purchasing?tab=orders",
    title: "Purchasing",
    heading: "Orders and suppliers",
    open: { label: "An order", link: /^\/purchasing\/orders\/[0-9a-f-]{36}$/ },
  },
  {
    label: "Purchasing: invoices",
    path: "/purchasing?tab=invoices",
    title: "Purchasing",
    open: { label: "An invoice", link: /^\/purchasing\/invoices\/[0-9a-f-]{36}$/ },
  },
  { label: "Purchasing: reorder", path: "/purchasing?tab=reorder", title: "Purchasing" },
  {
    label: "Purchasing: suppliers",
    path: "/purchasing?tab=suppliers",
    title: "Purchasing",
    open: { label: "A supplier", link: /^\/purchasing\/suppliers\/[0-9a-f-]{36}$/ },
  },
  {
    label: "Reports",
    path: "/reports",
    title: "Reports",
    heading: "Reports",
    open: { label: "A report", link: /^\/reports\/[^/]+$/, all: 8 },
  },
  { label: "Activity: movements", path: "/activity", title: "Activity" },
  { label: "Activity: ChatGPT", path: "/activity/chatgpt", title: "Activity" },
];

/** Admin sees everything Office does, plus the activity log tabs, team and costs. */
const admin: Visit[] = [
  ...office.slice(0, -2),
  { label: "Activity: movements", path: "/activity", title: "Activity" },
  { label: "Activity: ChatGPT", path: "/activity/chatgpt", title: "Activity" },
  { label: "Activity: security", path: "/activity/security", title: "Activity" },
  { label: "Activity: audit trail", path: "/activity/audit", title: "Activity" },
  { label: "Activity: usage", path: "/activity/usage", title: "Activity" },
  {
    label: "Team and access",
    path: "/team",
    title: "Team & access",
    heading: "Who can do what",
    open: { label: "A person's page", link: /^\/team\/[0-9a-f-]{36}$/ },
  },
  { label: "Costs", path: "/billing", title: "Costs", heading: "Costs" },
  ...yours,
];

const engineer: Visit[] = [
  { label: "Home", path: "/dashboard", title: "Overview", heading: /Good to see you/ },
  { label: "Stock list", path: "/stock", title: "Find stock" },
  {
    label: "Jobs",
    path: "/jobs",
    title: "Jobs",
    heading: "Jobs and their stock",
    open: { label: "A job's page", link: /^\/jobs\/[0-9a-f-]{36}$/ },
  },
  {
    label: "Van",
    path: "/vans",
    title: "Vans",
    open: { label: "A van's page", link: /^\/vans\/[0-9a-f-]{36}$/ },
  },
  { label: "Stock counts", path: "/stocktakes", title: "Stock counts" },
  { label: "Locations map", path: "/locations", title: "Locations" },
  { label: "Own activity", path: "/activity", title: "Activity", heading: "Your activity" },
  { label: "Offline mode setting", path: "/profile#offline", title: "Profile" },
  ...yours.slice(1),
  ...["/inventory", "/requests", "/purchasing", "/reports", "/team", "/billing"].map(
    (path): Visit => ({ label: `Refused: ${path}`, path, refused: true }),
  ),
];

const officeRole: Visit[] = [
  ...office,
  ...yours,
  ...["/team", "/billing"].map((path): Visit => ({
    label: `Refused: ${path}`,
    path,
    refused: true,
  })),
  ...["security", "audit", "usage"].map((tab): Visit => ({
    label: `Sent back to movements: /activity/${tab}`,
    path: `/activity/${tab}`,
    redirectsTo: "/activity",
    title: "Activity",
  })),
];

export const visits: Record<Role, readonly Visit[]> = {
  admin,
  office: officeRole,
  engineer,
};

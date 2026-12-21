import AssessmentRounded from "@mui/icons-material/AssessmentRounded";
import HomeRounded from "@mui/icons-material/HomeRounded";
import Inventory2Rounded from "@mui/icons-material/Inventory2Rounded";
import LocalShippingRounded from "@mui/icons-material/LocalShippingRounded";
import ManageAccountsRounded from "@mui/icons-material/ManageAccountsRounded";
import ShoppingCartRounded from "@mui/icons-material/ShoppingCartRounded";
import WorkOutlineRounded from "@mui/icons-material/WorkOutlineRounded";
import type { SvgIconProps } from "@mui/material/SvgIcon";
import type { ComponentType } from "react";

import { isAdminRole } from "@stockcontrol/contracts";

import type { SessionFeatures, UserRole } from "./auth/auth-types";

interface RoleHolder {
  readonly role: UserRole;
}

/**
 * One page a section opens. Tabs are what used to be separate menu entries:
 * the left-hand menu is for the half-dozen places somebody goes to work, and
 * the pages that belong together sit one tab apart inside them.
 */
export interface SectionTab {
  readonly path: string;
  readonly label: string;
  /** The name in the browser tab, which keeps the page's long-standing name. */
  readonly title: string;
  /** Shown as a tooltip, so a tab explains itself. */
  readonly description: string;
  /** Roles that may open the page. An empty list means every signed-in user. */
  readonly roles: readonly UserRole[];
  /** A page behind a server flag: absent entirely until the flag is on. */
  readonly requiresFeature?: keyof SessionFeatures;
  /**
   * The Admin-only logs. These tabs share one layout that stays mounted, so
   * their filters (which live in the address) are remembered per tab.
   */
  readonly remembersFilters?: boolean;
}

export interface NavigationSection {
  readonly id: SectionId;
  readonly label: string;
  readonly description: string;
  readonly icon: ComponentType<SvgIconProps>;
  readonly tabs: readonly SectionTab[];
}

export type SectionId = "home" | "stock" | "jobs" | "van" | "buying" | "reports" | "admin";

/**
 * A page that has no tab of its own but belongs to a section, such as the
 * "Book in a delivery" page that the Stock section's button opens.
 */
interface RelatedRoute {
  readonly path: string;
  readonly title: string;
  readonly section: SectionId | undefined;
  readonly roles: readonly UserRole[];
  readonly requiresFeature?: keyof SessionFeatures;
}

/*
 * Deny by default: a caller that forgets to pass the real, server-decided
 * features sees a flagged page as absent, never as present. The opposite
 * default would mean one missed call site quietly shows the review queue in a
 * deployment that has not turned the flag on.
 */
const noFeatures: SessionFeatures = { stockCapture: false };

const everyone: readonly UserRole[] = [];
const office: readonly UserRole[] = ["Office", "Admin", "Maintainer"];
const admins: readonly UserRole[] = ["Admin", "Maintainer"];

/**
 * Each role gets the sections it works in and nothing else. An Engineer's
 * "Stock" is a search box and the map; Office and Admin also get the catalogue,
 * vans and counts. The same address can sit in a different section for a
 * different role (/vans is "My van" for an Engineer and a Stock tab for Office),
 * which is why a section's tabs are filtered by role before anything uses them.
 */
export const navigationSections: readonly NavigationSection[] = [
  {
    id: "home",
    label: "Home",
    description: "What needs you today.",
    icon: HomeRounded,
    tabs: [
      {
        path: "/dashboard",
        label: "Home",
        title: "Overview",
        description: "What needs you today.",
        roles: everyone,
      },
    ],
  },
  {
    id: "stock",
    label: "Stock",
    description: "Find stock, see where it is, and keep it counted.",
    icon: Inventory2Rounded,
    tabs: [
      {
        path: "/stock",
        label: "Find",
        title: "Find stock",
        description: "Search what is free to take.",
        roles: ["Engineer"],
      },
      {
        path: "/inventory",
        label: "Items",
        title: "Inventory",
        description: "Find stock and see what is free to take in each store.",
        roles: office,
      },
      {
        path: "/locations",
        label: "Map",
        title: "Locations",
        description: "Find stores, shelves and job sites on the map.",
        roles: everyone,
      },
      {
        path: "/vans",
        label: "Vans",
        title: "Vans",
        description: "See what each van holds and ask for it to be topped up.",
        roles: office,
      },
      {
        path: "/stocktakes",
        label: "Counts",
        title: "Stock counts",
        description: "Count a store or a van and correct stock to what is really there.",
        roles: office,
      },
    ],
  },
  {
    id: "jobs",
    label: "Jobs",
    description: "Set stock aside for jobs and take it to site.",
    icon: WorkOutlineRounded,
    tabs: [
      {
        path: "/jobs",
        label: "Jobs",
        title: "Jobs",
        description: "Set stock aside for jobs and take it to site.",
        roles: everyone,
      },
      {
        path: "/requests",
        label: "Stock requests",
        title: "Stock requests",
        description: "Review requests from the team.",
        roles: office,
      },
    ],
  },
  {
    id: "van",
    label: "My van",
    description: "What is in your van, and counting it.",
    icon: LocalShippingRounded,
    tabs: [
      {
        path: "/vans",
        label: "Van",
        title: "Vans",
        description: "See what your van holds and ask for it to be topped up.",
        roles: ["Engineer"],
      },
      {
        path: "/stocktakes",
        label: "Counts",
        title: "Stock counts",
        description: "Count your van and correct stock to what is really there.",
        roles: ["Engineer"],
      },
    ],
  },
  {
    id: "buying",
    label: "Buying",
    description: "Turn what is running low into orders, and receive deliveries into stock.",
    icon: ShoppingCartRounded,
    tabs: [
      {
        path: "/purchasing",
        label: "Buying",
        title: "Purchasing",
        description: "Turn what is running low into orders, and receive deliveries into stock.",
        roles: office,
      },
    ],
  },
  {
    id: "reports",
    label: "Reports",
    description: "Stock value, job costs, usage and the history of every change.",
    icon: AssessmentRounded,
    tabs: [
      {
        path: "/reports",
        label: "Reports",
        title: "Reports",
        description: "Stock value, job costs, usage and more, to download or print.",
        roles: office,
      },
      {
        path: "/activity",
        label: "History",
        title: "Activity",
        description: "See the full history of stock changes.",
        roles: office,
        remembersFilters: true,
      },
      {
        path: "/activity/chatgpt",
        label: "ChatGPT",
        title: "Activity",
        description: "What ChatGPT has looked at and changed.",
        roles: office,
        requiresFeature: "mcpActivity",
        remembersFilters: true,
      },
    ],
  },
  {
    id: "admin",
    label: "Admin",
    description: "People, security and what the system costs.",
    icon: ManageAccountsRounded,
    tabs: [
      {
        path: "/team",
        label: "Team",
        title: "Team & access",
        description: "Add people, set their role and reset their password.",
        roles: admins,
      },
      {
        path: "/activity/security",
        label: "Sign-ins and alerts",
        title: "Activity",
        description: "Who has signed in, and anything worth a second look.",
        roles: admins,
        remembersFilters: true,
      },
      {
        path: "/activity/audit",
        label: "Who did what",
        title: "Activity",
        description: "Who changed what in the app.",
        roles: admins,
        remembersFilters: true,
      },
      {
        path: "/activity/usage",
        label: "Team use",
        title: "Activity",
        description: "How much the team uses the app.",
        roles: admins,
        remembersFilters: true,
      },
      {
        path: "/billing",
        label: "Costs",
        title: "Costs",
        description: "See what hosting and AI cost and where it is heading.",
        roles: admins,
      },
      {
        path: "/activity/usage-statistics",
        label: "Usage statistics",
        title: "Usage statistics",
        description: "Where the app is hard to use, and what to change first.",
        roles: ["Maintainer"],
        remembersFilters: true,
      },
    ],
  },
] as const;

const relatedRoutes: readonly RelatedRoute[] = [
  {
    path: "/stock-capture",
    title: "Goods in",
    section: "stock",
    roles: office,
    requiresFeature: "stockCapture",
  },
  {
    path: "/book-in",
    title: "Book in a delivery",
    section: "buying",
    roles: office,
  },
  { path: "/assistant", title: "Assistant", section: undefined, roles: office },
];

/** Every address that is gated by role or flag, for the route guard. */
export interface GatedRoute {
  readonly path: string;
  readonly roles: readonly UserRole[];
  readonly requiresFeature?: keyof SessionFeatures;
}

export const gatedRoutes: readonly GatedRoute[] = [
  ...navigationSections.flatMap((section) => section.tabs),
  ...relatedRoutes,
];

export function canAccessRoute(
  user: RoleHolder,
  route: GatedRoute,
  features: SessionFeatures = noFeatures,
): boolean {
  if (route.requiresFeature !== undefined && !features[route.requiresFeature]) {
    return false;
  }

  return route.roles.length === 0 || route.roles.includes(user.role);
}

/**
 * The tabs of a section that this person may open. The same address may be
 * listed by two sections for different roles, so a section never offers a tab
 * the role cannot reach.
 */
export function tabsForUser(
  user: RoleHolder,
  section: NavigationSection,
  features: SessionFeatures = noFeatures,
): readonly SectionTab[] {
  return section.tabs.filter((tab) => canAccessRoute(user, tab, features));
}

export interface VisibleSection extends NavigationSection {
  readonly visibleTabs: readonly SectionTab[];
  /** Where the menu entry goes: the section's first page for this role. */
  readonly landingPath: string;
}

export function sectionsForUser(
  user: RoleHolder,
  features: SessionFeatures = noFeatures,
): readonly VisibleSection[] {
  return navigationSections.flatMap((section) => {
    const visibleTabs = tabsForUser(user, section, features);
    const landing = visibleTabs[0];

    return landing === undefined ? [] : [{ ...section, visibleTabs, landingPath: landing.path }];
  });
}

/**
 * Where a page sits, for the highlighted menu entry, the header title and the
 * tab strip. The longest matching address wins, so /inventory/import is an
 * Items page and /activity/security is a Security page rather than History.
 */
export interface Placement {
  readonly section: VisibleSection | undefined;
  /** Set only when the page is exactly a tab, which is when the strip shows. */
  readonly tab: SectionTab | undefined;
  readonly title: string | undefined;
}

export function placeRoute(
  user: RoleHolder,
  pathname: string,
  features: SessionFeatures = noFeatures,
): Placement {
  const sections = sectionsForUser(user, features);
  const candidates: { readonly path: string; readonly placement: Placement }[] = [];

  for (const section of sections) {
    for (const tab of section.visibleTabs) {
      candidates.push({
        path: tab.path,
        placement: { section, tab: pathname === tab.path ? tab : undefined, title: tab.title },
      });
    }
  }

  for (const route of relatedRoutes) {
    if (canAccessRoute(user, route, features)) {
      candidates.push({
        path: route.path,
        placement: {
          section: sections.find((section) => section.id === route.section),
          tab: undefined,
          title: route.title,
        },
      });
    }
  }

  const best = candidates
    .filter(({ path }) => pathname === path || pathname.startsWith(`${path}/`))
    .sort((left, right) => right.path.length - left.path.length)[0];

  return best?.placement ?? { section: undefined, tab: undefined, title: undefined };
}

/**
 * ChatGPT activity is an Office and Admin view, and only exists where ChatGPT
 * access is switched on. It is a tab of Reports rather than a menu entry.
 */
export function canSeeChatGptActivity(
  user: RoleHolder,
  features: SessionFeatures = noFeatures,
): boolean {
  return features.mcpActivity === true && (user.role === "Office" || isAdminRole(user.role));
}

/**
 * The Sign-ins and alerts, Who did what and Team use tabs show how named colleagues sign in
 * and what they change, so they are for Admins only. The server enforces it;
 * this only keeps a tab out of sight for somebody who would be refused.
 */
export function canSeeActivityLog(user: RoleHolder): boolean {
  return isAdminRole(user.role);
}

/** Only the Maintainer, who looks after the app, sees how it is used. An Admin does not. */
export function canSeeUsageStatistics(user: RoleHolder): boolean {
  return user.role === "Maintainer";
}

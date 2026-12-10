import PlaylistAddCheckCircleRounded from "@mui/icons-material/PlaylistAddCheckCircleRounded";
import DashboardRounded from "@mui/icons-material/DashboardRounded";
import Inventory2Rounded from "@mui/icons-material/Inventory2Rounded";
import ManageAccountsRounded from "@mui/icons-material/ManageAccountsRounded";
import PlaylistAddCheckRounded from "@mui/icons-material/PlaylistAddCheckRounded";
import ReceiptLongRounded from "@mui/icons-material/ReceiptLongRounded";
import WorkOutlineRounded from "@mui/icons-material/WorkOutlineRounded";
import AssessmentRounded from "@mui/icons-material/AssessmentRounded";
import ShoppingCartRounded from "@mui/icons-material/ShoppingCartRounded";
import FactCheckRounded from "@mui/icons-material/FactCheckRounded";
import PaymentsRounded from "@mui/icons-material/PaymentsRounded";
import LocalShippingRounded from "@mui/icons-material/LocalShippingRounded";
import MapRounded from "@mui/icons-material/MapRounded";
import AutoAwesomeRounded from "@mui/icons-material/AutoAwesomeRounded";
import type { SvgIconProps } from "@mui/material/SvgIcon";
import type { ComponentType } from "react";

import type { SessionFeatures, UserRole } from "./auth/auth-types";

interface RoleHolder {
  readonly role: UserRole;
}

export interface NavigationItem {
  readonly path: string;
  readonly label: string;
  /** Shown as the item's tooltip, so a new section explains itself. */
  readonly description: string;
  /** Roles that may open the section. An empty list means every signed-in user. */
  readonly roles: readonly UserRole[];
  readonly icon: ComponentType<SvgIconProps>;
  /** A section behind a server flag: absent entirely until the flag is on,
   * regardless of role. */
  readonly requiresFeature?: keyof SessionFeatures;
}

/*
 * Deny by default: a caller that forgets to pass the real, server-decided
 * features sees a flagged section as absent, never as present. The opposite
 * default would mean one missed call site quietly shows the review queue in a
 * deployment that has not turned the flag on.
 */
const noFeatures: SessionFeatures = { stockCapture: false };

/**
 * Each role gets the sections it works in and nothing else. An Engineer's
 * Overview *is* the stock list, so a separate Inventory section would only be
 * the same table one click further away; Office and Admin keep it because they
 * also create and edit the catalogue from there.
 */
export const navigationItems: readonly NavigationItem[] = [
  {
    path: "/dashboard",
    label: "Overview",
    description: "Your stock, your jobs and what you have committed.",
    roles: [],
    icon: DashboardRounded,
  },
  {
    path: "/inventory",
    label: "Inventory",
    description: "Find stock and see what is ready to use in each store.",
    roles: ["Office", "Admin"],
    icon: Inventory2Rounded,
  },
  {
    path: "/stock-capture",
    label: "Goods in",
    description: "Photograph or scan what has arrived and add it to stock in one go.",
    roles: ["Office", "Admin"],
    icon: PlaylistAddCheckCircleRounded,
    requiresFeature: "stockCapture",
  },
  {
    path: "/assistant",
    label: "Assistant",
    description:
      "Chat with StockControl: ask about your stock, send a photo, or ask it to make a change.",
    roles: ["Office", "Admin"],
    icon: AutoAwesomeRounded,
  },
  {
    path: "/jobs",
    label: "Jobs",
    description: "Reserve stock for jobs and collect it to site.",
    roles: [],
    icon: WorkOutlineRounded,
  },
  {
    path: "/requests",
    label: "Stock requests",
    description: "Review requests from the team.",
    roles: ["Office", "Admin"],
    icon: PlaylistAddCheckRounded,
  },
  {
    path: "/activity",
    label: "Activity",
    description: "See the full history of stock changes.",
    roles: [],
    icon: ReceiptLongRounded,
  },
  {
    path: "/locations",
    label: "Locations",
    description: "Find stores, shelves and job sites on the map.",
    roles: [],
    icon: MapRounded,
  },
  {
    path: "/vans",
    label: "Vans",
    description: "See what each van holds and ask for it to be topped up.",
    roles: [],
    icon: LocalShippingRounded,
  },
  {
    path: "/stocktakes",
    label: "Stock counts",
    description: "Count a store or a van and correct stock to what is really there.",
    roles: [],
    icon: FactCheckRounded,
  },
  {
    path: "/purchasing",
    label: "Purchasing",
    description: "Turn what is running low into orders, and receive deliveries into stock.",
    roles: ["Office", "Admin"],
    icon: ShoppingCartRounded,
  },
  {
    path: "/reports",
    label: "Reports",
    description: "Stock value, job costs, usage and more, to download or print.",
    roles: ["Office", "Admin"],
    icon: AssessmentRounded,
  },
  {
    path: "/team",
    label: "Team & access",
    description: "Create users, set their role and review what they have done.",
    roles: ["Admin"],
    icon: ManageAccountsRounded,
  },
  {
    path: "/billing",
    label: "Costs",
    description: "See what hosting and AI cost, where it is heading, and how to spend less.",
    roles: ["Admin"],
    icon: PaymentsRounded,
  },
] as const;

export function canAccessNavigationItem(
  user: RoleHolder,
  item: NavigationItem,
  features: SessionFeatures = noFeatures,
): boolean {
  if (item.requiresFeature !== undefined && !features[item.requiresFeature]) {
    return false;
  }

  return item.roles.length === 0 || item.roles.includes(user.role);
}

export function navigationForUser(
  user: RoleHolder,
  features: SessionFeatures = noFeatures,
): readonly NavigationItem[] {
  return navigationItems.filter((item) => canAccessNavigationItem(user, item, features));
}

/**
 * ChatGPT activity is an Office and Admin view, and only exists where ChatGPT
 * access is switched on. It is a tab of Activity rather than a menu entry.
 */
export function canSeeChatGptActivity(
  user: RoleHolder,
  features: SessionFeatures = noFeatures,
): boolean {
  return features.mcpActivity === true && (user.role === "Office" || user.role === "Admin");
}

/**
 * The Security, Audit trail and Usage tabs show how named colleagues sign in
 * and what they change, so they are for Admins only. The server enforces it;
 * this only keeps a tab out of sight for somebody who would be refused.
 */
export function canSeeActivityLog(user: RoleHolder): boolean {
  return user.role === "Admin";
}

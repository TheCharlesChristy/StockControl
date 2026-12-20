import type { UserRole } from "./auth";
import type { ItemSummaryView, LocationBalanceView, TransactionView } from "./inventory";
import type { JobSummaryView, ReservationView } from "./jobs";
import type { StockRequestView } from "./stock-requests";

/**
 * The dashboard is the one screen that differs by role, so its payload does
 * too. An Engineer is shown their own work; Office and Admin are shown what
 * the business needs decided. Discriminating on `role` keeps the two shapes
 * honest at the type level rather than leaving optional fields everywhere.
 */

export interface DashboardReservationView extends ReservationView {
  readonly jobId: string;
  readonly jobNumber: string;
  readonly jobName: string;
}

/** A job the engineer is assigned to, with the stock sitting on its site. */
export interface EngineerJobView extends JobSummaryView {
  readonly jobSiteStock: readonly LocationBalanceView[];
}

export interface EngineerDashboardResponse {
  readonly role: "Engineer";
  readonly myJobs: readonly EngineerJobView[];
  readonly myReservations: readonly DashboardReservationView[];
  readonly myRequests: readonly StockRequestView[];
}

/** A closed job that still has stock sitting at its site, which closing does not move. */
export interface ClosedJobStockView {
  readonly jobId: string;
  readonly number: string;
  readonly name: string;
  readonly closedAt: string | null;
  /** How many different items are left there. */
  readonly itemCount: number;
}

export interface OfficeDashboardResponse {
  readonly role: "Office" | "Admin";
  /** Items whose available quantity has fallen below their threshold. */
  readonly lowStock: readonly ItemSummaryView[];
  readonly upcomingJobs: readonly JobSummaryView[];
  /** The oldest first, because they are the likeliest to have been forgotten. */
  readonly closedJobsWithStock: readonly ClosedJobStockView[];
  readonly openReservations: readonly DashboardReservationView[];
  readonly myReservations: readonly DashboardReservationView[];
  readonly pendingRequests: readonly StockRequestView[];
  readonly recentTransactions: readonly TransactionView[];
  readonly counts: {
    readonly items: number;
    readonly openJobs: number;
    readonly openReservations: number;
    readonly pendingRequests: number;
    /** Every item below its minimum, where `lowStock` above is only the first few. */
    readonly lowStock: number;
    /** Open jobs an engineer has finished and the office has not yet signed off. */
    readonly jobsAwaitingSignOff: number;
    /** Purchase orders that have been sent and are not yet fully received. */
    readonly ordersOnTheWay: number;
  };
  /**
   * Which first-day jobs are already done, so Overview can show a short
   * checklist to a new installation and then stop. Derived from the data, so
   * there is nothing to keep in step.
   */
  readonly setup: {
    readonly hasStore: boolean;
    readonly hasItems: boolean;
    readonly hasStock: boolean;
    readonly hasTeammate: boolean;
  };
}

export type DashboardResponse = EngineerDashboardResponse | OfficeDashboardResponse;

export function isEngineerDashboard(
  dashboard: DashboardResponse,
): dashboard is EngineerDashboardResponse {
  return dashboard.role === "Engineer";
}

/** Narrowing helper for code that only has the role to hand. */
export function dashboardRoleIsEngineer(role: UserRole): boolean {
  return role === "Engineer";
}

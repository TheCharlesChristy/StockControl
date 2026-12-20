import type { TrainingVideo } from "../runner.js";
import { adminAssistant } from "./admin-assistant.js";
import { adminReportsActivityAndCosts } from "./admin-reports-activity-and-costs.js";
import { adminTeamAndAccess } from "./admin-team-and-access.js";
import { engineerAskForStock } from "./engineer-ask-for-stock.js";
import { engineerBookOut } from "./engineer-book-out.js";
import { engineerFinishJob } from "./engineer-finish-job.js";
import { engineerGettingAround } from "./engineer-getting-around.js";
import { engineerPutBack } from "./engineer-put-back.js";
import { engineerStockCount } from "./engineer-stock-count.js";
import { officeOrderAndReceive } from "./office-order-and-receive.js";
import { officeReceiveAndMoveStock } from "./office-receive-and-move-stock.js";
import { officeRequestsAndSignOff } from "./office-requests-and-sign-off.js";
import { officeStockCount } from "./office-stock-count.js";
import { officeSupplierInvoice } from "./office-supplier-invoice.js";

/** In the order a person would watch them. */
export const videos: readonly TrainingVideo[] = [
  engineerGettingAround,
  engineerBookOut,
  engineerPutBack,
  engineerAskForStock,
  engineerFinishJob,
  engineerStockCount,
  officeReceiveAndMoveStock,
  officeRequestsAndSignOff,
  officeOrderAndReceive,
  officeSupplierInvoice,
  officeStockCount,
  adminTeamAndAccess,
  adminReportsActivityAndCosts,
  adminAssistant,
];

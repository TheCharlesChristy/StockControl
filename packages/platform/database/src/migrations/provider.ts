import type { Migration, MigrationProvider } from "kysely/migration";

import { foundationMigration, foundationMigrationIntegrity } from "./0001-foundation";
import { stockMigration, stockMigrationIntegrity } from "./0002-stock";
import { collaborationMigration, collaborationMigrationIntegrity } from "./0003-collaboration";
import { locationsMapsMigration, locationsMapsMigrationIntegrity } from "./0004-locations-maps";
import { photosMigration, photosMigrationIntegrity } from "./0005-photos";
import {
  passwordManagementMigration,
  passwordManagementMigrationIntegrity,
} from "./0006-password-management";
import {
  assistedStockCaptureMigration,
  assistedStockCaptureMigrationIntegrity,
} from "./0007-assisted-stock-capture";
import { usernamesMigration, usernamesMigrationIntegrity } from "./0008-usernames";
import { mcpIntegrationMigration, mcpIntegrationMigrationIntegrity } from "./0009-mcp-integration";
import {
  mcpOAuthAuthorizationRequestsMigration,
  mcpOAuthAuthorizationRequestsMigrationIntegrity,
} from "./0010-mcp-oauth-authorization-requests";
import {
  mcpOAuthInteroperabilityMigration,
  mcpOAuthInteroperabilityMigrationIntegrity,
} from "./0011-mcp-oauth-interoperability";
import {
  mcpEffectLinkTypesMigration,
  mcpEffectLinkTypesMigrationIntegrity,
} from "./0012-mcp-effect-link-types";
import { aiUsageEventsMigration, aiUsageEventsMigrationIntegrity } from "./0013-ai-usage-events";
import { assistantChatMigration, assistantChatMigrationIntegrity } from "./0014-assistant-chat";
import {
  receiptReviewSuggestionsMigration,
  receiptReviewSuggestionsMigrationIntegrity,
} from "./0015-receipt-review-suggestions";
import {
  captureBatchLabelsMigration,
  captureBatchLabelsMigrationIntegrity,
} from "./0016-capture-batch-labels";
import {
  stockRequestBatchesMigration,
  stockRequestBatchesMigrationIntegrity,
} from "./0017-stock-request-batches";
import { vansMigration, vansMigrationIntegrity } from "./0018-vans";
import { alertsMigration, alertsMigrationIntegrity } from "./0020-alerts";
import { costsMigration, costsMigrationIntegrity } from "./0021-costs";
import { purchasingMigration, purchasingMigrationIntegrity } from "./0022-purchasing";
import {
  undoAndJobFinishMigration,
  undoAndJobFinishMigrationIntegrity,
} from "./0019-undo-and-job-finish";
import {
  transferDestinationIndexMigration,
  transferDestinationIndexMigrationIntegrity,
} from "./0023-transfer-destination-index";
import {
  jobSignoffAndReopenMigration,
  jobSignoffAndReopenMigrationIntegrity,
} from "./0024-job-signoff-and-reopen";
import { leaverCleanUpMigration, leaverCleanUpMigrationIntegrity } from "./0025-leaver-clean-up";
import { stocktakeMigration, stocktakeMigrationIntegrity } from "./0026-stocktake";
import {
  supplierInvoicesMigration,
  supplierInvoicesMigrationIntegrity,
} from "./0027-supplier-invoices";
import { activityLogMigration, activityLogMigrationIntegrity } from "./0028-activity-log";
import { supplierPacksMigration, supplierPacksMigrationIntegrity } from "./0029-supplier-packs";
import {
  offlineCommandsMigration,
  offlineCommandsMigrationIntegrity,
} from "./0030-offline-commands";
import {
  invoiceWithoutFileMigration,
  invoiceWithoutFileMigrationIntegrity,
} from "./0031-invoice-without-file";
import {
  usageStatisticsMigration,
  usageStatisticsMigrationIntegrity,
} from "./0032-usage-statistics";
import {
  railwayUsageCacheMigration,
  railwayUsageCacheMigrationIntegrity,
} from "./0033-railway-usage-cache";
import type { MigrationIntegrityDescriptor } from "./integrity";

export const MIGRATION_NAMES = [
  "0001_foundation",
  "0002_stock",
  "0003_collaboration",
  "0004_locations_maps",
  "0005_photos",
  "0006_password_management",
  "0007_assisted_stock_capture",
  "0008_usernames",
  "0009_mcp_integration",
  "0010_mcp_oauth_authorization_requests",
  "0011_mcp_oauth_interoperability",
  "0012_mcp_effect_link_types",
  "0013_ai_usage_events",
  "0014_assistant_chat",
  "0015_receipt_review_suggestions",
  "0016_capture_batch_labels",
  "0017_stock_request_batches",
  "0018_vans",
  "0019_undo_and_job_finish",
  "0020_alerts",
  "0021_costs",
  "0022_purchasing",
  "0023_transfer_destination_index",
  "0024_job_signoff_and_reopen",
  "0025_leaver_clean_up",
  "0026_stocktake",
  "0027_supplier_invoices",
  "0028_activity_log",
  "0029_supplier_packs",
  "0030_offline_commands",
  "0031_invoice_without_file",
  "0032_usage_statistics",
  "0033_railway_usage_cache",
] as const;

const migrations: Readonly<Record<(typeof MIGRATION_NAMES)[number], Migration>> = Object.freeze({
  "0001_foundation": foundationMigration,
  "0002_stock": stockMigration,
  "0003_collaboration": collaborationMigration,
  "0004_locations_maps": locationsMapsMigration,
  "0005_photos": photosMigration,
  "0006_password_management": passwordManagementMigration,
  "0007_assisted_stock_capture": assistedStockCaptureMigration,
  "0008_usernames": usernamesMigration,
  "0009_mcp_integration": mcpIntegrationMigration,
  "0010_mcp_oauth_authorization_requests": mcpOAuthAuthorizationRequestsMigration,
  "0011_mcp_oauth_interoperability": mcpOAuthInteroperabilityMigration,
  "0012_mcp_effect_link_types": mcpEffectLinkTypesMigration,
  "0013_ai_usage_events": aiUsageEventsMigration,
  "0014_assistant_chat": assistantChatMigration,
  "0015_receipt_review_suggestions": receiptReviewSuggestionsMigration,
  "0016_capture_batch_labels": captureBatchLabelsMigration,
  "0017_stock_request_batches": stockRequestBatchesMigration,
  "0018_vans": vansMigration,
  "0019_undo_and_job_finish": undoAndJobFinishMigration,
  "0020_alerts": alertsMigration,
  "0021_costs": costsMigration,
  "0022_purchasing": purchasingMigration,
  "0023_transfer_destination_index": transferDestinationIndexMigration,
  "0024_job_signoff_and_reopen": jobSignoffAndReopenMigration,
  "0025_leaver_clean_up": leaverCleanUpMigration,
  "0026_stocktake": stocktakeMigration,
  "0027_supplier_invoices": supplierInvoicesMigration,
  "0028_activity_log": activityLogMigration,
  "0029_supplier_packs": supplierPacksMigration,
  "0030_offline_commands": offlineCommandsMigration,
  "0031_invoice_without_file": invoiceWithoutFileMigration,
  "0032_usage_statistics": usageStatisticsMigration,
  "0033_railway_usage_cache": railwayUsageCacheMigration,
});

export const MIGRATION_INTEGRITY_MANIFEST = Object.freeze({
  "0001_foundation": foundationMigrationIntegrity,
  "0002_stock": stockMigrationIntegrity,
  "0003_collaboration": collaborationMigrationIntegrity,
  "0004_locations_maps": locationsMapsMigrationIntegrity,
  "0005_photos": photosMigrationIntegrity,
  "0006_password_management": passwordManagementMigrationIntegrity,
  "0007_assisted_stock_capture": assistedStockCaptureMigrationIntegrity,
  "0008_usernames": usernamesMigrationIntegrity,
  "0009_mcp_integration": mcpIntegrationMigrationIntegrity,
  "0010_mcp_oauth_authorization_requests": mcpOAuthAuthorizationRequestsMigrationIntegrity,
  "0011_mcp_oauth_interoperability": mcpOAuthInteroperabilityMigrationIntegrity,
  "0012_mcp_effect_link_types": mcpEffectLinkTypesMigrationIntegrity,
  "0013_ai_usage_events": aiUsageEventsMigrationIntegrity,
  "0014_assistant_chat": assistantChatMigrationIntegrity,
  "0015_receipt_review_suggestions": receiptReviewSuggestionsMigrationIntegrity,
  "0016_capture_batch_labels": captureBatchLabelsMigrationIntegrity,
  "0017_stock_request_batches": stockRequestBatchesMigrationIntegrity,
  "0018_vans": vansMigrationIntegrity,
  "0019_undo_and_job_finish": undoAndJobFinishMigrationIntegrity,
  "0020_alerts": alertsMigrationIntegrity,
  "0021_costs": costsMigrationIntegrity,
  "0022_purchasing": purchasingMigrationIntegrity,
  "0023_transfer_destination_index": transferDestinationIndexMigrationIntegrity,
  "0024_job_signoff_and_reopen": jobSignoffAndReopenMigrationIntegrity,
  "0025_leaver_clean_up": leaverCleanUpMigrationIntegrity,
  "0026_stocktake": stocktakeMigrationIntegrity,
  "0027_supplier_invoices": supplierInvoicesMigrationIntegrity,
  "0028_activity_log": activityLogMigrationIntegrity,
  "0029_supplier_packs": supplierPacksMigrationIntegrity,
  "0030_offline_commands": offlineCommandsMigrationIntegrity,
  "0031_invoice_without_file": invoiceWithoutFileMigrationIntegrity,
  "0032_usage_statistics": usageStatisticsMigrationIntegrity,
  "0033_railway_usage_cache": railwayUsageCacheMigrationIntegrity,
}) satisfies Readonly<Record<(typeof MIGRATION_NAMES)[number], MigrationIntegrityDescriptor>>;

export class StockControlMigrationProvider implements MigrationProvider {
  public getMigrations(): Promise<Record<string, Migration>> {
    return Promise.resolve({ ...migrations });
  }
}

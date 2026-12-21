import type { ColumnType, Generated, JSONColumnType } from "kysely";

export const STOCKCONTROL_SCHEMA = "stockcontrol";

export type JsonPrimitive = boolean | number | string | null;
export type JsonValue = JsonObject | JsonPrimitive | readonly JsonValue[];

export interface JsonObject {
  readonly [key: string]: JsonValue;
}

export type ImmutableColumn<Value> = ColumnType<Value, Value, never>;

/**
 * A jsonb column holding an array. `JSONColumnType` only admits objects, and
 * a JS array passed as a parameter becomes a PostgreSQL array literal that
 * jsonb rejects, so these are written as serialised JSON — the same trap
 * `locations.search_aliases` documents.
 */
export type JsonArrayColumn = ColumnType<JsonValue, string | undefined, string>;
export type GeneratedImmutableColumn<Value> = ColumnType<Value, Value | undefined, never>;

export interface SystemMetadataTable {
  readonly key: string;
  readonly value: JSONColumnType<JsonObject, JsonObject, JsonObject>;
  readonly created_at: Generated<Date>;
  readonly updated_at: Generated<Date>;
}

export interface MigrationIntegrityTable {
  readonly migration_name: string;
  readonly migration_version: number;
  readonly checksum: string;
  readonly recorded_at: Generated<Date>;
}

export type UserRole = "Engineer" | "Office" | "Admin" | "Maintainer";
export type LocationKind = "Store" | "JobSite" | "Van";
export type MapBackgroundKind = "Blank" | "FloorPlan";
export type MapStatus = "Active" | "Archived";
export type JobStatus = "Open" | "Closed";
export type ReservationStatus = "Open" | "Fulfilled" | "Released";
export type TransactionKind =
  "Receive" | "Issue" | "Transfer" | "Adjust" | "Reserve" | "Collect" | "Release" | "Reversal";

export interface UsersTable {
  readonly id: ImmutableColumn<string>;
  /** The sign-in identifier, stored lowercase. */
  readonly username: string;
  /** Optional contact information; nothing is ever sent to it. */
  readonly email: string | null;
  readonly display_name: string;
  readonly role: UserRole;
  readonly password_hash: string;
  /** True while the current password was chosen by somebody other than the user. */
  readonly must_change_password: Generated<boolean>;
  readonly password_changed_at: Date | null;
  readonly is_active: Generated<boolean>;
  /** When the account was last switched off; null while it is active. */
  readonly deactivated_at: Date | null;
  /** Set once the retention job has replaced the person's details with a placeholder. */
  readonly anonymised_at: Date | null;
  /** False once the person has switched off the anonymous counting of how they use the app. */
  readonly usage_statistics_enabled: Generated<boolean>;
  /** True once the person has dismissed the one-line notice about the counting. */
  readonly usage_notice_seen: Generated<boolean>;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
}

/**
 * One anonymous thing that happened in the app. There is no user id on
 * purpose, and every text column holds a value from a fixed list in
 * `@stockcontrol/contracts`.
 */
export interface UsageEventsTable {
  readonly id: GeneratedImmutableColumn<string>;
  readonly occurred_hour: ImmutableColumn<Date>;
  readonly visit_id: ImmutableColumn<string>;
  readonly role: ImmutableColumn<"Engineer" | "Office">;
  readonly device: ImmutableColumn<"phone" | "desktop">;
  readonly kind: ImmutableColumn<string>;
  readonly screen: ImmutableColumn<string>;
  readonly control: ImmutableColumn<string | null>;
  readonly task: ImmutableColumn<string | null>;
  readonly duration_ms: ImmutableColumn<number | null>;
  readonly error_kind: ImmutableColumn<string | null>;
}

export type SecurityEventKind =
  "SignInSucceeded" | "SignInFailed" | "SignInLocked" | "PasswordChanged";

/** Who tried to sign in, from where. Insert-only to the API; `user_id` is null for an unknown name. */
export interface SecurityEventsTable {
  readonly id: ImmutableColumn<string>;
  readonly occurred_at: GeneratedImmutableColumn<Date>;
  readonly kind: ImmutableColumn<SecurityEventKind>;
  readonly user_id: ImmutableColumn<string | null>;
  readonly ip_address: ImmutableColumn<string>;
  readonly device_label: ImmutableColumn<string>;
  readonly new_browser: ImmutableColumn<boolean>;
  readonly new_network: ImmutableColumn<boolean>;
  readonly unusual_hour: ImmutableColumn<boolean>;
}

export type AuditAction =
  "Created" | "Changed" | "Removed" | "Exported" | "RoleChanged" | "AccountChanged";

/** One change somebody made, described from the route that ran and never from what they typed. */
export interface AuditEventsTable {
  readonly id: ImmutableColumn<string>;
  readonly occurred_at: GeneratedImmutableColumn<Date>;
  readonly actor_user_id: ImmutableColumn<string>;
  readonly area: ImmutableColumn<string>;
  readonly action: ImmutableColumn<AuditAction>;
  readonly summary: ImmutableColumn<string>;
  readonly record_id: ImmutableColumn<string | null>;
  readonly device_label: ImmutableColumn<string>;
}

export interface SessionsTable {
  readonly id: ImmutableColumn<string>;
  readonly user_id: ImmutableColumn<string>;
  readonly issued_at: GeneratedImmutableColumn<Date>;
  readonly expires_at: ImmutableColumn<Date>;
}

export type OAuthGrantEventType =
  "Connected" | "Reauthorised" | "ScopeChanged" | "Revoked" | "Refreshed" | "RefreshReplayDetected";

export interface OAuthGrantsTable {
  readonly id: ImmutableColumn<string>;
  readonly user_id: ImmutableColumn<string>;
  readonly client_id: ImmutableColumn<string>;
  readonly redirect_uri: ImmutableColumn<string>;
  readonly resource_uri: string | null;
  readonly granted_scopes: JsonArrayColumn;
  readonly authorization_code_hash: string | null;
  readonly authorization_code_challenge: string | null;
  readonly authorization_code_method: string | null;
  readonly authorization_code_expires_at: Date | null;
  readonly authorization_code_used_at: Date | null;
  readonly access_token_hash: string | null;
  readonly access_token_expires_at: Date | null;
  readonly refresh_token_hash: string | null;
  readonly refresh_token_expires_at: Date | null;
  readonly revoked_at: Date | null;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
}

export interface OAuthGrantEventsTable {
  readonly id: ImmutableColumn<string>;
  readonly grant_id: ImmutableColumn<string>;
  readonly user_id: ImmutableColumn<string>;
  readonly event_type: ImmutableColumn<OAuthGrantEventType>;
  readonly scopes: JsonArrayColumn;
  readonly occurred_at: GeneratedImmutableColumn<Date>;
}

export interface OAuthAuthorizationRequestsTable {
  readonly id: ImmutableColumn<string>;
  readonly user_id: string | null;
  readonly client_id: ImmutableColumn<string>;
  readonly redirect_uri: ImmutableColumn<string>;
  readonly resource_uri: string | null;
  readonly approval_handle_hash: string | null;
  readonly state: string | null;
  readonly requested_scopes: JsonArrayColumn;
  readonly code_challenge: ImmutableColumn<string>;
  readonly code_challenge_method: ImmutableColumn<string>;
  readonly authorization_code_hash: string | null;
  readonly expires_at: ImmutableColumn<Date>;
  readonly approved_at: Date | null;
  readonly consumed_at: Date | null;
  readonly authorization_code_expires_at: Date | null;
  readonly denied_at: Date | null;
  readonly created_at: GeneratedImmutableColumn<Date>;
}

export interface OAuthRefreshTokensTable {
  readonly id: ImmutableColumn<string>;
  readonly grant_id: ImmutableColumn<string>;
  readonly client_id: ImmutableColumn<string>;
  readonly resource_uri: ImmutableColumn<string>;
  readonly token_hash: ImmutableColumn<string>;
  readonly expires_at: ImmutableColumn<Date>;
  readonly used_at: Date | null;
  readonly revoked_at: Date | null;
  readonly created_at: GeneratedImmutableColumn<Date>;
}

export type McpOperation = "read" | "write";
export type McpToolCallEventType =
  "Received" | "Authorised" | "Denied" | "Succeeded" | "Failed" | "Interrupted";

export interface McpToolCallsTable {
  readonly id: ImmutableColumn<string>;
  readonly correlation_id: ImmutableColumn<string>;
  readonly actor_user_id: string | null;
  readonly oauth_grant_id: string | null;
  readonly tool_name: ImmutableColumn<string>;
  readonly contract_version: ImmutableColumn<string>;
  readonly operation: ImmutableColumn<McpOperation>;
  readonly arguments: JSONColumnType<JsonObject, string, string>;
  readonly arguments_sha256: ImmutableColumn<string>;
  readonly action_summary: string | null;
  readonly client_request_id: string | null;
  readonly received_at: GeneratedImmutableColumn<Date>;
}

export interface McpToolCallEventsTable {
  readonly id: ImmutableColumn<string>;
  readonly call_id: ImmutableColumn<string>;
  readonly actor_user_id: string | null;
  readonly oauth_grant_id: string | null;
  readonly event_type: ImmutableColumn<McpToolCallEventType>;
  readonly occurred_at: GeneratedImmutableColumn<Date>;
  readonly failure_code: string | null;
  readonly duration_ms: number | null;
  readonly result_summary: JSONColumnType<JsonObject, string | undefined, string>;
  readonly record_count: number | null;
  readonly record_types: JsonArrayColumn;
  readonly response_digest: string | null;
}

export interface McpEffectLinksTable {
  readonly id: ImmutableColumn<string>;
  readonly call_id: ImmutableColumn<string>;
  readonly effect_type: ImmutableColumn<string>;
  readonly effect_id: ImmutableColumn<string>;
  readonly linked_at: GeneratedImmutableColumn<Date>;
}

export interface McpCommandReceiptsTable {
  readonly id: ImmutableColumn<string>;
  readonly actor_user_id: ImmutableColumn<string>;
  readonly tool_name: ImmutableColumn<string>;
  readonly idempotency_key: ImmutableColumn<string>;
  readonly request_fingerprint: ImmutableColumn<string>;
  readonly call_id: ImmutableColumn<string>;
  readonly result: JSONColumnType<JsonObject, string, string>;
  readonly result_digest: ImmutableColumn<string>;
  readonly committed_at: GeneratedImmutableColumn<Date>;
}

export interface JobsTable {
  readonly id: ImmutableColumn<string>;
  readonly number: ImmutableColumn<string>;
  readonly name: string;
  readonly customer: string;
  readonly status: Generated<JobStatus>;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
  readonly closed_at: Date | null;
}

export interface LocationsTable {
  readonly id: ImmutableColumn<string>;
  readonly code: ImmutableColumn<string>;
  readonly name: string;
  readonly kind: ImmutableColumn<LocationKind>;
  readonly job_id: ImmutableColumn<string | null>;
  readonly is_active: Generated<boolean>;
  /** Null for a job site, which is a place stock can sit but nothing you draw. */
  readonly map_id: string | null;
  readonly geometry: JSONColumnType<JsonObject, JsonObject, JsonObject> | null;
  readonly z_order: Generated<number>;
  /*
   * Written as serialised JSON, not as an array. node-postgres turns a JS array
   * parameter into a PostgreSQL array literal — `{"north cache"}` — which a
   * jsonb column rejects. Objects happen to serialise correctly, which is why
   * `geometry` above works and this did not.
   */
  readonly search_aliases: ColumnType<readonly string[], string | undefined, string>;
  /** Recomputed from geometry on every map save; never set by a user. */
  readonly derived_parent_id: string | null;
  readonly archived_at: Date | null;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
}

export interface MapsTable {
  readonly id: ImmutableColumn<string>;
  readonly code: ImmutableColumn<string>;
  readonly name: string;
  readonly background_kind: Generated<MapBackgroundKind>;
  readonly background_asset_id: string | null;
  readonly background_metadata: JSONColumnType<JsonObject, JsonObject, JsonObject>;
  readonly status: Generated<MapStatus>;
  readonly revision: Generated<number>;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
}

export interface FloorPlanDocumentsTable {
  readonly id: ImmutableColumn<string>;
  readonly object_key: ImmutableColumn<string>;
  readonly original_file_name: string;
  readonly media_type: "image/png" | "image/jpeg";
  readonly byte_length: number;
  readonly sha256: string;
  readonly created_by_user_id: ImmutableColumn<string>;
  readonly created_at: GeneratedImmutableColumn<Date>;
}

export interface UserProfilePhotosTable {
  readonly id: ImmutableColumn<string>;
  readonly user_id: ImmutableColumn<string>;
  readonly object_key: ImmutableColumn<string>;
  readonly original_file_name: string;
  readonly media_type: "image/png" | "image/jpeg";
  readonly byte_length: number;
  readonly sha256: string;
  readonly created_at: GeneratedImmutableColumn<Date>;
}

export interface ItemPhotosTable {
  readonly id: ImmutableColumn<string>;
  readonly item_id: ImmutableColumn<string>;
  readonly object_key: ImmutableColumn<string>;
  readonly original_file_name: string;
  readonly media_type: "image/png" | "image/jpeg";
  readonly byte_length: number;
  readonly sha256: string;
  readonly display_order: number;
  readonly created_by_user_id: ImmutableColumn<string>;
  readonly created_at: GeneratedImmutableColumn<Date>;
}

export interface MapEditEventsTable {
  readonly id: ImmutableColumn<string>;
  readonly map_id: ImmutableColumn<string>;
  readonly actor_user_id: ImmutableColumn<string>;
  readonly action: string;
  readonly before_state: JSONColumnType<JsonObject | null, JsonObject | null, JsonObject | null>;
  readonly after_state: JSONColumnType<JsonObject | null, JsonObject | null, JsonObject | null>;
  readonly reason: string | null;
  readonly occurred_at: GeneratedImmutableColumn<Date>;
}

export interface ItemsTable {
  readonly id: ImmutableColumn<string>;
  readonly reference: ImmutableColumn<string>;
  readonly name: string;
  readonly unit: string;
  readonly barcode: string | null;
  readonly part_number: string | null;
  readonly low_stock_threshold: string | null;
  /** What the office says it usually costs, in pounds. */
  readonly unit_cost: string | null;
  /** What the last order cost, written when an order is received. */
  readonly last_paid_cost: string | null;
  readonly last_paid_reference: string | null;
  readonly last_paid_at: Date | null;
  readonly is_active: Generated<boolean>;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
}

export interface StockLevelsTable {
  readonly id: ImmutableColumn<string>;
  readonly item_id: ImmutableColumn<string>;
  readonly location_id: ImmutableColumn<string>;
  readonly quantity: Generated<string>;
  readonly updated_at: Generated<Date>;
}

export interface ReservationsTable {
  readonly id: ImmutableColumn<string>;
  readonly job_id: ImmutableColumn<string>;
  readonly item_id: ImmutableColumn<string>;
  readonly quantity_reserved: string;
  readonly quantity_collected: Generated<string>;
  readonly status: Generated<ReservationStatus>;
  readonly created_by_user_id: ImmutableColumn<string>;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
}

export type StockRequestStatus = "Pending" | "Approved" | "Rejected" | "Cancelled";

/** Who is working a job. Several people may work the same one. */
export interface JobAssignmentsTable {
  readonly job_id: ImmutableColumn<string>;
  readonly user_id: ImmutableColumn<string>;
  readonly assigned_by_user_id: ImmutableColumn<string>;
  readonly assigned_at: GeneratedImmutableColumn<Date>;
}

/** Who drives a van. Two people can share one. */
export interface VanAssignmentsTable {
  readonly van_location_id: ImmutableColumn<string>;
  readonly user_id: ImmutableColumn<string>;
  readonly assigned_by_user_id: ImmutableColumn<string>;
  readonly assigned_at: GeneratedImmutableColumn<Date>;
}

/** An engineer's "this job is done", waiting for the office to close it. */
export interface JobFinishesTable {
  readonly id: ImmutableColumn<string>;
  readonly job_id: ImmutableColumn<string>;
  readonly finished_by_user_id: ImmutableColumn<string>;
  readonly finished_at: GeneratedImmutableColumn<Date>;
}

/** Who signed a finish off, sent it back, or reopened a closed job, and why. */
export interface JobEventsTable {
  readonly id: ImmutableColumn<string>;
  readonly job_id: ImmutableColumn<string>;
  /** The finish this is about, when there was one. */
  readonly finish_id: ImmutableColumn<string | null>;
  readonly kind: ImmutableColumn<"SignedOff" | "SentBack" | "Reopened">;
  readonly by_user_id: ImmutableColumn<string>;
  readonly note: ImmutableColumn<string | null>;
  readonly created_at: GeneratedImmutableColumn<Date>;
}

/** What became of each part on site when the job was finished. */
export interface JobFinishLinesTable {
  readonly finish_id: ImmutableColumn<string>;
  readonly item_id: ImmutableColumn<string>;
  readonly quantity_used: ImmutableColumn<string>;
  readonly quantity_put_back: ImmutableColumn<string>;
  readonly quantity_left: ImmutableColumn<string>;
}

export type PurchaseOrderStatus = "Draft" | "Sent" | "PartReceived" | "Received" | "Cancelled";

/** Somebody a part is bought from. A business contact, not a member of staff. */
export interface SuppliersTable {
  readonly id: ImmutableColumn<string>;
  readonly name: string;
  readonly contact_name: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly notes: string | null;
  readonly is_active: Generated<boolean>;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
}

/**
 * One pack a supplier sells a part in. The price is for the whole pack, before
 * VAT; a part can have several packs per supplier, one per size.
 */
export interface SupplierItemPacksTable {
  readonly id: ImmutableColumn<string>;
  readonly supplier_id: ImmutableColumn<string>;
  readonly item_id: ImmutableColumn<string>;
  readonly name: string | null;
  readonly pack_size: string;
  readonly pack_price: string | null;
  readonly supplier_reference: string | null;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
}

export interface PurchaseOrdersTable {
  readonly id: ImmutableColumn<string>;
  readonly reference: ImmutableColumn<string>;
  readonly supplier_id: ImmutableColumn<string>;
  readonly status: PurchaseOrderStatus;
  readonly expected_on: string | null;
  readonly note: string | null;
  readonly created_by_user_id: ImmutableColumn<string>;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly sent_at: Date | null;
  readonly updated_at: Generated<Date>;
}

export interface PurchaseOrderLinesTable {
  readonly id: ImmutableColumn<string>;
  readonly order_id: ImmutableColumn<string>;
  readonly item_id: ImmutableColumn<string>;
  readonly quantity_ordered: string;
  readonly quantity_received: Generated<string>;
  /** A price per unit. For a pack line it is the pack price divided by the pack size. */
  readonly unit_price: string | null;
  /** The pack this line was ordered in, and copies of it as it was at the time. */
  readonly pack_id: string | null;
  readonly pack_name: string | null;
  readonly pack_size: string | null;
  readonly pack_price: string | null;
}

export type StocktakeStatus = "Counting" | "InReview" | "Posted" | "Cancelled";

/** A count of one store or van. A worksheet: it never changes a balance itself. */
export interface StocktakesTable {
  readonly id: ImmutableColumn<string>;
  readonly reference: ImmutableColumn<string>;
  readonly location_id: ImmutableColumn<string>;
  readonly status: StocktakeStatus;
  readonly started_by_user_id: ImmutableColumn<string>;
  readonly started_at: GeneratedImmutableColumn<Date>;
  readonly finished_by_user_id: string | null;
  readonly finished_at: Date | null;
  readonly posted_by_user_id: string | null;
  readonly posted_at: Date | null;
  readonly cancelled_by_user_id: string | null;
  readonly cancelled_at: Date | null;
  readonly note: string | null;
  readonly updated_at: Generated<Date>;
}

/** One part in a count. Counted, expected and counter are all null until it is counted. */
export interface StocktakeLinesTable {
  readonly stocktake_id: ImmutableColumn<string>;
  readonly item_id: ImmutableColumn<string>;
  readonly counted_quantity: string | null;
  /** The ledger's balance at the moment of counting, not when the count began. */
  readonly expected_quantity: string | null;
  readonly counted_by_user_id: string | null;
  readonly counted_at: Date | null;
  readonly first_counted_quantity: string | null;
  readonly adjustment_transaction_id: string | null;
}

export type SupplierInvoicePaymentStatus = "Unpaid" | "PartPaid" | "Paid" | "Disputed" | "Void";
export type SupplierInvoiceMediaType = "image/jpeg" | "image/png" | "application/pdf";

/** A supplier's invoice against a purchase order. Nothing in it moves stock or rewrites a cost. */
export interface SupplierInvoicesTable {
  readonly id: ImmutableColumn<string>;
  readonly order_id: ImmutableColumn<string>;
  readonly supplier_id: ImmutableColumn<string>;
  readonly invoice_number: string | null;
  readonly invoice_date: string | null;
  readonly due_on: string | null;
  readonly net_total: string | null;
  readonly vat_total: string | null;
  readonly gross_total: string | null;
  readonly payment_status: Generated<SupplierInvoicePaymentStatus>;
  readonly paid_amount: string | null;
  readonly paid_on: string | null;
  readonly note: string | null;
  /** All five file columns are null together (a typed invoice) or set together. */
  readonly object_key: string | null;
  readonly original_file_name: string | null;
  readonly media_type: SupplierInvoiceMediaType | null;
  readonly byte_length: number | null;
  readonly sha256: string | null;
  readonly uploaded_by_user_id: ImmutableColumn<string>;
  readonly uploaded_at: GeneratedImmutableColumn<Date>;
  readonly read_by_user_id: string | null;
  readonly read_at: Date | null;
  readonly checked_by_user_id: string | null;
  readonly checked_at: Date | null;
  readonly updated_at: Generated<Date>;
}

export interface SupplierInvoiceLinesTable {
  readonly id: ImmutableColumn<string>;
  readonly invoice_id: ImmutableColumn<string>;
  readonly position: ImmutableColumn<number>;
  readonly description: string;
  readonly supplier_reference: string | null;
  readonly quantity: string | null;
  readonly unit_price: string | null;
  readonly line_total: string | null;
  readonly order_line_id: string | null;
}

export type AlertKind =
  | "NewRequest"
  | "LowStock"
  | "VanBelowLevel"
  | "JobFinished"
  | "RequestDecided"
  | "JobSentBack"
  | "JobReopened"
  | "StocktakeReady";

/** A message to one person, shown in the app and kept for a short while. */
export interface AlertsTable {
  readonly id: ImmutableColumn<string>;
  readonly user_id: ImmutableColumn<string>;
  readonly kind: ImmutableColumn<AlertKind>;
  readonly title: ImmutableColumn<string>;
  readonly body: ImmutableColumn<string>;
  readonly link: ImmutableColumn<string>;
  readonly dedupe_key: ImmutableColumn<string | null>;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly read_at: Date | null;
}

/** A switch somebody has changed. No row means the alert is on. */
export interface AlertPreferencesTable {
  readonly user_id: ImmutableColumn<string>;
  readonly kind: ImmutableColumn<AlertKind>;
  readonly enabled: boolean;
  readonly updated_at: Generated<Date>;
}

/** How much of a part a van should usually hold. Configuration, not history. */
export interface VanLevelsTable {
  readonly van_location_id: ImmutableColumn<string>;
  readonly item_id: ImmutableColumn<string>;
  readonly level: string;
  readonly updated_at: Generated<Date>;
}

/** Demand that has been asked for. It changes no stock level until approved. */
export interface StockRequestsTable {
  readonly id: ImmutableColumn<string>;
  readonly reference: ImmutableColumn<string>;
  readonly item_id: ImmutableColumn<string>;
  readonly job_id: ImmutableColumn<string | null>;
  readonly quantity: string;
  readonly note: string | null;
  readonly status: Generated<StockRequestStatus>;
  readonly requested_by_user_id: ImmutableColumn<string>;
  readonly decided_by_user_id: string | null;
  readonly decided_at: Date | null;
  readonly decision_note: string | null;
  readonly reservation_id: string | null;
  /** Set when the request is to top up a van; approving it moves stock there. */
  readonly van_id: ImmutableColumn<string | null>;
  /** Requests raised together in one basket share this; a lone request has none. */
  readonly batch_id: ImmutableColumn<string | null>;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
}

/** Append-only. The runtime role holds select and insert only. */
export interface TransactionsTable {
  readonly id: ImmutableColumn<string>;
  readonly kind: ImmutableColumn<TransactionKind>;
  readonly item_id: ImmutableColumn<string>;
  readonly quantity: ImmutableColumn<string>;
  readonly from_location_id: ImmutableColumn<string | null>;
  readonly to_location_id: ImmutableColumn<string | null>;
  readonly job_id: ImmutableColumn<string | null>;
  readonly reservation_id: ImmutableColumn<string | null>;
  readonly reason: ImmutableColumn<string | null>;
  /** Set on a Reversal: the earlier line it undoes. At most one Reversal per line. */
  readonly reverses_transaction_id: ImmutableColumn<string | null>;
  /** The part's cost at the time of the movement; null means no cost was known. */
  readonly unit_cost: ImmutableColumn<string | null>;
  readonly actor_user_id: ImmutableColumn<string>;
  readonly occurred_at: GeneratedImmutableColumn<Date>;
  /** When the person did it, by their phone's clock, if it was queued without signal. */
  readonly performed_offline_at: GeneratedImmutableColumn<Date | null>;
}

/** Proves a command sent from a phone, possibly more than once, took effect once. */
export interface CommandReceiptsTable {
  readonly id: ImmutableColumn<string>;
  readonly actor_user_id: ImmutableColumn<string>;
  readonly kind: ImmutableColumn<string>;
  readonly client_command_id: ImmutableColumn<string>;
  readonly request_fingerprint: ImmutableColumn<string>;
  readonly performed_at: ImmutableColumn<Date | null>;
  readonly result: JSONColumnType<JsonObject, string, never>;
  readonly received_at: GeneratedImmutableColumn<Date>;
}

/*
 * Assisted stock capture. Every table below holds operational state that is
 * purged after the session finishes; none of it is a business record. The
 * receipt those sessions produce lives in `transactions` and outlives all of
 * this, which is why nothing in the ledger points back here.
 */

export type StockCaptureBatchStatus = "Open" | "Completed" | "Cancelled";

export type RecognitionSessionStatus =
  | "AwaitingUpload"
  | "Queued"
  | "ProcessingBarcode"
  | "ProcessingImages"
  | "Enriching"
  | "Fusing"
  | "ReviewReady"
  | "Committed"
  | "Failed"
  | "Cancelled"
  | "Expired";

export type RecognitionImageStatus = "Pending" | "Verified" | "Rejected" | "Deleted";
export type RecognitionCandidateKind = "InternalItem" | "ExternalDraft";
export type RecognitionConfidenceBand = "Strong" | "Possible" | "Weak";
export type RecognitionJobType = "Recognize" | "BuildExemplars" | "DeleteObjects";
export type RecognitionJobStatus = "Ready" | "Running" | "Succeeded" | "Retry" | "Failed";
export type StockCaptureEntryStatus = "Pending" | "Committed";
export type RecognitionFeedbackOutcome = "Accepted" | "Edited" | "RejectedAll";

export interface StockCaptureBatchesTable {
  readonly id: ImmutableColumn<string>;
  readonly actor_user_id: ImmutableColumn<string>;
  readonly default_location_id: string | null;
  /** The name a person gave this intake, if any. */
  readonly label: string | null;
  readonly request_hash: ImmutableColumn<string>;
  readonly status: Generated<StockCaptureBatchStatus>;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
  readonly closed_at: Date | null;
}

export interface StockRecognitionSessionsTable {
  readonly id: ImmutableColumn<string>;
  readonly batch_id: ImmutableColumn<string>;
  readonly actor_user_id: ImmutableColumn<string>;
  readonly request_hash: ImmutableColumn<string>;
  readonly status: Generated<RecognitionSessionStatus>;
  readonly photo_count: number;
  /** Validated observations, never trusted matches. */
  readonly local_codes: JsonArrayColumn;
  readonly model_manifest: JSONColumnType<JsonObject, string | undefined, string>;
  readonly review_suggestion: JSONColumnType<JsonObject | null, string | undefined, string | null>;
  readonly selected_candidate_id: string | null;
  readonly committed_item_id: string | null;
  /** A stable code. Never a model, OCR or driver message. */
  readonly failure_code: string | null;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
  readonly expires_at: Date;
}

export interface StockRecognitionImagesTable {
  readonly id: ImmutableColumn<string>;
  readonly session_id: ImmutableColumn<string>;
  readonly ordinal: ImmutableColumn<number>;
  readonly object_key: ImmutableColumn<string>;
  readonly sha256: string;
  readonly media_type: "image/jpeg" | "image/webp";
  readonly byte_length: number;
  readonly width: number;
  readonly height: number;
  readonly status: Generated<RecognitionImageStatus>;
  /** Versioned float16 query vector, discarded with the rest of the evidence. */
  readonly embedding: Buffer | null;
  readonly embedding_model: string | null;
  readonly crop_metadata: JSONColumnType<JsonObject, string | undefined, string>;
  readonly delete_after: Date;
  readonly deleted_at: Date | null;
  readonly created_at: GeneratedImmutableColumn<Date>;
}

export interface StockRecognitionCandidatesTable {
  readonly id: ImmutableColumn<string>;
  readonly session_id: ImmutableColumn<string>;
  readonly rank: number;
  readonly kind: RecognitionCandidateKind;
  readonly item_id: string | null;
  readonly identity: JSONColumnType<JsonObject, string | undefined, string>;
  readonly confidence_band: RecognitionConfidenceBand;
  /** Internal ordering only. Never shown to a person as a probability. */
  readonly fusion_score: number;
  readonly evidence: JsonArrayColumn;
  readonly model_manifest: JSONColumnType<JsonObject, string | undefined, string>;
  readonly created_at: GeneratedImmutableColumn<Date>;
}

/** The durable queue ADR 0004 specifies. Claimed with `for update skip locked`. */
export interface StockRecognitionJobsTable {
  readonly id: ImmutableColumn<string>;
  readonly session_id: string | null;
  readonly job_type: ImmutableColumn<RecognitionJobType>;
  readonly payload_version: ImmutableColumn<number>;
  readonly payload: JSONColumnType<JsonObject, string | undefined, string>;
  readonly status: Generated<RecognitionJobStatus>;
  readonly deduplication_key: ImmutableColumn<string>;
  readonly attempt_count: Generated<number>;
  readonly max_attempts: number;
  readonly available_at: Generated<Date>;
  readonly lease_owner: string | null;
  readonly leased_until: Date | null;
  readonly last_error_code: string | null;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
  readonly completed_at: Date | null;
}

/** Only a human-confirmed result creates one of these. */
export interface ItemVisualExamplesTable {
  readonly id: ImmutableColumn<string>;
  readonly item_id: ImmutableColumn<string>;
  readonly embedding: ImmutableColumn<Buffer>;
  readonly embedding_model: ImmutableColumn<string>;
  readonly crop_object_key: string | null;
  readonly source_session_id: string | null;
  readonly source_image_id: string | null;
  readonly verified_by_user_id: ImmutableColumn<string>;
  readonly quality_score: number;
  readonly created_at: GeneratedImmutableColumn<Date>;
  /** Soft retirement, so a model upgrade does not delete provenance. */
  readonly retired_at: Date | null;
}

export interface StockCaptureEntriesTable {
  readonly id: ImmutableColumn<string>;
  readonly batch_id: ImmutableColumn<string>;
  readonly session_id: ImmutableColumn<string>;
  readonly actor_user_id: ImmutableColumn<string>;
  readonly request_hash: ImmutableColumn<string>;
  readonly status: Generated<StockCaptureEntryStatus>;
  readonly item_id: string | null;
  readonly transaction_id: string | null;
  readonly created_item: boolean | null;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly committed_at: Date | null;
}

/** Telemetry for a later offline calibration release. Holds no raw model text. */
export interface RecognitionFeedbackTable {
  readonly id: ImmutableColumn<string>;
  readonly session_id: ImmutableColumn<string>;
  readonly actor_user_id: ImmutableColumn<string>;
  readonly outcome: ImmutableColumn<RecognitionFeedbackOutcome>;
  readonly selected_rank: ImmutableColumn<number | null>;
  readonly final_item_id: ImmutableColumn<string | null>;
  readonly corrected_fields: JsonArrayColumn;
  readonly shown_candidate_ids: JsonArrayColumn;
  readonly stage_availability: JSONColumnType<JsonObject, string | undefined, string>;
  readonly timings: JSONColumnType<JsonObject, string | undefined, string>;
  readonly model_manifest: JSONColumnType<JsonObject, string | undefined, string>;
  readonly created_at: GeneratedImmutableColumn<Date>;
}

export type AiUsageOutcome = "succeeded" | "failed";

/**
 * Millionths of a US dollar are held as bigint, which the driver returns as a
 * string, so a sum read back needs `Number()` (safe far beyond any real bill).
 */
export interface AiUsageEventsTable {
  readonly id: ImmutableColumn<string>;
  readonly occurred_at: GeneratedImmutableColumn<Date>;
  readonly feature: ImmutableColumn<string>;
  readonly model: ImmutableColumn<string>;
  readonly provider_host: ImmutableColumn<string>;
  readonly input_tokens: ImmutableColumn<number>;
  readonly cached_input_tokens: ImmutableColumn<number>;
  readonly output_tokens: ImmutableColumn<number>;
  readonly estimated_cost_micro_usd: ColumnType<string, number | string, never>;
  readonly pricing_basis: ImmutableColumn<string | null>;
  readonly outcome: ImmutableColumn<AiUsageOutcome>;
  readonly latency_ms: ImmutableColumn<number>;
  readonly request_id: ImmutableColumn<string | null>;
  readonly actor_user_id: ImmutableColumn<string>;
}

export type AssistantActionStatus = "Pending" | "Confirmed" | "Cancelled" | "Expired" | "Failed";

export interface AssistantConversationsTable {
  readonly id: ImmutableColumn<string>;
  readonly user_id: ImmutableColumn<string>;
  readonly title: string;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly updated_at: Generated<Date>;
}

export interface AssistantMessagesTable {
  readonly id: ImmutableColumn<string>;
  readonly conversation_id: ImmutableColumn<string>;
  readonly seq: ImmutableColumn<number>;
  readonly role: ImmutableColumn<"user" | "assistant">;
  readonly body: ImmutableColumn<string>;
  /** Serialised JSON: what the assistant looked up, shown under its answer. */
  readonly steps: ColumnType<JsonValue, string | undefined, never>;
  readonly image_count: GeneratedImmutableColumn<number>;
  readonly cost_micro_usd: ColumnType<string, number | string | undefined, never>;
  readonly model_calls: GeneratedImmutableColumn<number>;
  readonly priced: GeneratedImmutableColumn<boolean>;
  readonly created_at: GeneratedImmutableColumn<Date>;
}

export interface AssistantActionsTable {
  readonly id: ImmutableColumn<string>;
  readonly user_id: ImmutableColumn<string>;
  readonly conversation_id: ImmutableColumn<string | null>;
  readonly message_id: ImmutableColumn<string | null>;
  readonly tool_name: ImmutableColumn<string>;
  readonly arguments: JSONColumnType<JsonObject, string, never>;
  readonly summary: ImmutableColumn<string>;
  readonly status: AssistantActionStatus;
  readonly result: JSONColumnType<JsonObject | null, string | null | undefined, string | null>;
  readonly failure_code: string | null;
  readonly created_at: GeneratedImmutableColumn<Date>;
  readonly expires_at: ImmutableColumn<Date>;
  readonly decided_at: Date | null;
}

/** What the Costs page has read from Railway; see migration 0033. */
export interface RailwayUsageCacheTable {
  readonly key: string;
  readonly payload: JSONColumnType<JsonObject, JsonObject, JsonObject>;
  readonly stored_at: Generated<Date>;
}

export interface StockControlDatabase {
  readonly ai_usage_events: AiUsageEventsTable;
  readonly assistant_actions: AssistantActionsTable;
  readonly assistant_conversations: AssistantConversationsTable;
  readonly assistant_messages: AssistantMessagesTable;
  readonly item_visual_examples: ItemVisualExamplesTable;
  readonly items: ItemsTable;
  readonly job_assignments: JobAssignmentsTable;
  readonly jobs: JobsTable;
  readonly locations: LocationsTable;
  readonly maps: MapsTable;
  readonly map_edit_events: MapEditEventsTable;
  readonly floor_plan_documents: FloorPlanDocumentsTable;
  readonly user_profile_photos: UserProfilePhotosTable;
  readonly van_assignments: VanAssignmentsTable;
  readonly van_levels: VanLevelsTable;
  readonly job_finishes: JobFinishesTable;
  readonly job_finish_lines: JobFinishLinesTable;
  readonly job_events: JobEventsTable;
  readonly stocktakes: StocktakesTable;
  readonly stocktake_lines: StocktakeLinesTable;
  readonly alerts: AlertsTable;
  readonly alert_preferences: AlertPreferencesTable;
  readonly suppliers: SuppliersTable;
  readonly supplier_item_packs: SupplierItemPacksTable;
  readonly purchase_orders: PurchaseOrdersTable;
  readonly purchase_order_lines: PurchaseOrderLinesTable;
  readonly supplier_invoices: SupplierInvoicesTable;
  readonly supplier_invoice_lines: SupplierInvoiceLinesTable;
  readonly security_events: SecurityEventsTable;
  readonly audit_events: AuditEventsTable;
  readonly railway_usage_cache: RailwayUsageCacheTable;
  readonly usage_events: UsageEventsTable;
  readonly item_photos: ItemPhotosTable;
  readonly migration_integrity: MigrationIntegrityTable;
  readonly command_receipts: CommandReceiptsTable;
  readonly mcp_command_receipts: McpCommandReceiptsTable;
  readonly mcp_effect_links: McpEffectLinksTable;
  readonly mcp_tool_call_events: McpToolCallEventsTable;
  readonly mcp_tool_calls: McpToolCallsTable;
  readonly oauth_grant_events: OAuthGrantEventsTable;
  readonly oauth_authorization_requests: OAuthAuthorizationRequestsTable;
  readonly oauth_refresh_tokens: OAuthRefreshTokensTable;
  readonly oauth_grants: OAuthGrantsTable;
  readonly recognition_feedback: RecognitionFeedbackTable;
  readonly reservations: ReservationsTable;
  readonly sessions: SessionsTable;
  readonly stock_capture_batches: StockCaptureBatchesTable;
  readonly stock_capture_entries: StockCaptureEntriesTable;
  readonly stock_levels: StockLevelsTable;
  readonly stock_recognition_candidates: StockRecognitionCandidatesTable;
  readonly stock_recognition_images: StockRecognitionImagesTable;
  readonly stock_recognition_jobs: StockRecognitionJobsTable;
  readonly stock_recognition_sessions: StockRecognitionSessionsTable;
  readonly stock_requests: StockRequestsTable;
  readonly system_metadata: SystemMetadataTable;
  readonly transactions: TransactionsTable;
  readonly users: UsersTable;
}

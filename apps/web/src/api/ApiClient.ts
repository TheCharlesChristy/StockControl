import type {
  AiStatusResponse,
  AlertKind,
  AlertListResponse,
  AlertPreferencesResponse,
  BookOutResponse,
  FinishJobRequest,
  AssistantActionView,
  AssistantConversationListResponse,
  AssistantConversationView,
  AssistantSendRequest,
  AssistantStreamEvent,
  ChangePasswordRequest,
  ResetPasswordRequest,
  CreateItemRequest,
  CreateJobRequest,
  CreateMapRequest,
  CreateStockRequestBasketRequest,
  CreateStockRequestRequest,
  CreateUserRequest,
  DashboardResponse,
  ImageUploadRequest,
  IssueReportingConfigurationResponse,
  ItemDetailView,
  ItemImportPreview,
  ItemImportResult,
  ItemListResponse,
  JobDetailView,
  JobListResponse,
  JobStatus,
  LocationListResponse,
  StockOperationResponse,
  StockRequestBasketResponse,
  StockRequestListResponse,
  StockRequestStatus,
  StockRequestView,
  TransactionListResponse,
  UpdateItemRequest,
  UpdateUserRequest,
  UserActivityResponse,
  UserListResponse,
  VanDetailView,
  VanLevelInput,
  VanListResponse,
  VanResponse,
  SetStocktakeCountResponse,
  StocktakeDetailView,
  StocktakeListResponse,
  StocktakeResponse,
  StocktakeSummaryView,
  StocktakeUnderCountView,
  StocktakeUnderCountResponse,
  VanSummaryView,
  UserView,
  LocationSearchResult,
  MapSummaryView,
  MapView,
  SaveMapRequest,
  UploadFloorPlanRequest,
  ReportIssueRequest,
  ReportIssueResponse,
  CaptureUploadGrantResponse,
  CommitCaptureEntryRequest,
  CommitCaptureEntryResponse,
  CompleteCaptureUploadsRequest,
  RecognitionSessionSummaryView,
  RecognitionSessionView,
  RequestCaptureUploadsRequest,
  StartCaptureBatchRequest,
  UpdateCaptureBatchRequest,
  CaptureIntakeListResponse,
  CaptureIntakeSummary,
  StartRecognitionSessionRequest,
  StockCaptureBatchView,
  StockCaptureQueueSummary,
  ActivityLogWindow,
  UsageEventBatch,
  UsagePreference,
  UsageStatisticsAudience,
  UsageStatisticsResponse,
  UsageStatisticsWindow,
  AuditEventListResponse,
  AuditEventQuery,
  OwnSignInsResponse,
  SecurityOverviewResponse,
  UsageResponse,
  McpActivityListResponse,
  McpActivityQuery,
  McpConnectionListResponse,
  BillingAiResponse,
  BillingRailwayResponse,
  CreatePurchaseOrderRequest,
  InvoiceDetailView,
  InvoicePaymentStatus,
  InvoiceResponse,
  InvoiceListResponse,
  InvoiceSummaryView,
  InvoiceUploadRequest,
  OrderInvoicesResponse,
  ReadInvoiceResponse,
  UpdateInvoicePaymentRequest,
  UpdateInvoiceRequest,
  ReportId,
  ReportQuery,
  ReportSummary,
  ReportView,
  CreateSupplierRequest,
  OrderSuggestionsResponse,
  PurchaseOrderDetailView,
  PurchaseOrderListResponse,
  PurchaseOrderResponse,
  PurchaseOrderStatus,
  PurchaseOrderSummaryView,
  ReceiveAgainstOrderRequest,
  SupplierDetailView,
  SupplierListResponse,
  SupplierPackRequest,
  SupplierResponse,
  SupplierView,
  UpdatePurchaseOrderRequest,
  UpdateSupplierRequest,
} from "@stockcontrol/contracts";

/**
 * One typed client for the whole API. Every screen goes through it, so the
 * request shape, the error shape and the credential handling are decided once.
 */

export type FieldErrors = Readonly<Record<string, readonly string[]>>;

/** A failure the server described in Problem Details form. */
export class ApiError extends Error {
  public constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly errors: FieldErrors | undefined = undefined,
  ) {
    super(message);
    this.name = "ApiError";
  }

  /** The first message for a field, for putting next to the input it belongs to. */
  public fieldError(field: string): string | undefined {
    return this.errors?.[field]?.[0];
  }

  /**
   * Whether every part of this failure is already spoken for by a field.
   *
   * A form that shows "Enter a location." under the empty select does not also
   * need "Validation failed" shouted above it — the banner adds a word nobody
   * outside software uses and says less than the message beneath it. A dialog
   * uses this to keep the summary for failures the fields cannot explain.
   */
  public get hasFieldErrors(): boolean {
    return Object.keys(this.errors ?? {}).length > 0;
  }

  public get isValidation(): boolean {
    return this.status === 422;
  }

  public get isPermissionDenied(): boolean {
    return this.status === 403;
  }

  public get isUnauthenticated(): boolean {
    return this.status === 401;
  }
}

interface ProblemBody {
  readonly detail?: unknown;
  readonly code?: unknown;
  readonly errors?: unknown;
}

function toApiError(status: number, body: unknown): ApiError {
  const problem = (typeof body === "object" && body !== null ? body : {}) as ProblemBody;
  const detail =
    typeof problem.detail === "string" && problem.detail.length > 0
      ? problem.detail
      : "Something went wrong. Please try again.";
  const code = typeof problem.code === "string" ? problem.code : `http.${String(status)}`;
  const errors =
    typeof problem.errors === "object" && problem.errors !== null
      ? (problem.errors as FieldErrors)
      : undefined;

  return new ApiError(status, code, detail, errors);
}

type Query = Readonly<Record<string, string | number | undefined>>;

function toQueryString(query: Query | undefined): string {
  if (query === undefined) {
    return "";
  }

  const parameters = new URLSearchParams();

  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && String(value).length > 0) {
      parameters.set(key, String(value));
    }
  }

  const rendered = parameters.toString();
  return rendered.length === 0 ? "" : `?${rendered}`;
}

/**
 * The pages an engineer needs on a job and nothing else. Costs, people,
 * billing and the assistant are never kept on a phone for later.
 */
const SAVABLE_PATHS = [
  /^\/dashboard$/u,
  /^\/items(\/[^/]+)?$/u,
  /^\/items\/lookup$/u,
  /^\/jobs(\/[^/]+)?$/u,
  /^\/locations$/u,
  /^\/vans(\/[^/]+)?$/u,
] as const;

export const isSavable = (path: string): boolean =>
  SAVABLE_PATHS.some((pattern) => pattern.test(path));

type FetchImplementation = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * Raised on `window` when the server says the session is no longer valid. The
 * client cannot sign anybody out itself, and the auth provider checks for a
 * session only when the app opens, so an expiry mid-shift left the person in
 * the app seeing a raw error on every click. The provider listens for this and
 * looks again.
 */
export const SESSION_EXPIRED_EVENT = "stockcontrol:session-expired";

const signalExpiry = (status: number, path: string): void => {
  /* The auth endpoints answer 401 for ordinary reasons, such as a wrong password. */
  if (status !== 401 || path.startsWith("/auth/") || typeof window === "undefined") return;
  window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
};

/**
 * Raised for every refused request so the anonymous usage counter can note
 * that a screen showed a failure. It carries the status and nothing else, and
 * never fires for the counter's own requests, which would count themselves.
 */
export const API_FAILURE_EVENT = "stockcontrol:api-failure";

const signalFailure = (status: number, path: string): void => {
  if (path.startsWith("/usage-statistics") || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(API_FAILURE_EVENT, { detail: { status } }));
};

/**
 * What a command held back for want of signal looks like to the screen that
 * sent it: not a result, because nothing has happened to the stock yet.
 */
export interface QueuedResult {
  readonly queued: true;
  readonly commandId: string;
}

export const isQueued = (result: object): result is QueuedResult =>
  "queued" in result && (result as { queued?: unknown }).queued === true;

/** What the offline layer asks of the client; the client does not know how it is done. */
export interface OfflineHooks {
  /** Whether this phone has been set up to work offline, and by whom. */
  readonly active: boolean;
  /** The last request or probe failed for want of signal. */
  readonly knownOffline: boolean;
  remember(key: string, data: unknown): void;
  recall(key: string): Promise<unknown>;
  noteNetworkFailure(): void;
  noteReachable(): void;
  enqueue(command: {
    readonly id: string;
    readonly kind: "book-out" | "put-back" | "finish" | "collect";
    readonly path: string;
    readonly body: Readonly<Record<string, unknown>>;
    readonly summary: string;
    readonly performedAt: string;
  }): Promise<void>;
}

/** How long a command waits for the network before it is saved for later instead. */
const COMMAND_TIMEOUT_MS = 15_000;

/**
 * Whether a failure means "could not reach the server", as opposed to the
 * server answering with a refusal. Only the first is worth saving for later.
 */
const isNetworkFailure = (caught: unknown): boolean =>
  !(caught instanceof ApiError) &&
  (caught instanceof TypeError ||
    (caught instanceof DOMException &&
      (caught.name === "TimeoutError" || caught.name === "AbortError")));

export class ApiClient {
  private offline: OfflineHooks | null = null;

  public attachOffline(hooks: OfflineHooks): void {
    this.offline = hooks;
  }

  private readonly fetchImplementation: FetchImplementation;
  private writes = 0;

  public constructor(
    fetchImplementation: FetchImplementation = globalThis.fetch.bind(globalThis),
    private readonly baseUrl = "/api/v1",
  ) {
    this.fetchImplementation = (input, init) => {
      /*
       * Counting how the app is used changes nothing a person is looking at,
       * and counting it as a write would throw away the remembered lists on
       * every batch, which is exactly the slowness those lists exist to avoid.
       */
      const address =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if ((init?.method ?? "GET") !== "GET" && !address.includes("/usage-statistics/")) {
        this.writes += 1;
      }

      return fetchImplementation(input, init);
    };
  }

  /**
   * How many changes this browser has sent. A screen's remembered answer is
   * only reused while this has not moved, so something you just changed is
   * never shown as it was before you changed it.
   */
  public get writeCount(): number {
    return this.writes;
  }

  private async send<Result>(
    method: "DELETE" | "GET" | "PATCH" | "POST" | "PUT",
    path: string,
    options: {
      readonly body?: unknown;
      readonly query?: Query;
      readonly signal?: AbortSignal;
      /** Lets a request outlive the page, for the last batch of counts as a tab closes. */
      readonly keepalive?: boolean;
    } = {},
  ): Promise<Result> {
    const url = `${this.baseUrl}${path}${toQueryString(options.query)}`;
    const offline = method === "GET" && isSavable(path) ? this.offline : null;
    let response: Response;

    try {
      response = await this.fetchImplementation(url, {
        method,
        credentials: "include",
        headers: {
          Accept: "application/json",
          ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.keepalive === true ? { keepalive: true } : {}),
      });
    } catch (caught) {
      /* Only a failure to reach the server, not the screen giving up on a request it no longer needs. */
      if (options.signal?.aborted !== true && isNetworkFailure(caught)) {
        this.offline?.noteNetworkFailure();
        const saved = offline === null ? undefined : await offline.recall(url);

        if (saved !== undefined) return saved as Result;
      }

      throw caught;
    }

    this.offline?.noteReachable();

    const text = await response.text();
    /*
     * Parsed defensively, and only after the status has been considered. A
     * proxy in front of the API answers a 502 or a 504 with an HTML page, and
     * parsing that before checking `response.ok` turned a reportable server
     * failure into a raw SyntaxError that no caller was written to expect.
     */
    let parsed: unknown = undefined;
    let readable = true;

    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        readable = false;
      }
    }

    if (!response.ok) {
      signalExpiry(response.status, path);
      signalFailure(response.status, path);
      throw readable
        ? toApiError(response.status, parsed)
        : new ApiError(
            response.status,
            `http.${String(response.status)}`,
            "StockControl is not responding properly at the moment. Please try again.",
          );
    }

    if (!readable) {
      throw new ApiError(
        response.status,
        "response.unreadable",
        "StockControl sent a reply this app could not read. Please try again.",
      );
    }

    offline?.remember(url, parsed);

    return parsed as Result;
  }

  /**
   * Sends a stock command that an engineer may be making from a place with no
   * signal. If the server cannot be reached it is saved on the phone and sent
   * when signal returns; the same id goes with it either way, so if the first
   * try did reach the server and only the reply was lost, the second send is
   * recognised and does nothing.
   *
   * With offline working switched off this is a plain request.
   */
  private async sendOrQueue<Result extends object>(
    kind: "book-out" | "put-back" | "finish" | "collect",
    path: string,
    body: Readonly<Record<string, unknown>>,
    summary: string,
  ): Promise<Result | QueuedResult> {
    const offline = this.offline;

    if (offline === null || !offline.active) {
      return this.send<Result>("POST", path, { body });
    }

    const id = crypto.randomUUID();
    const performedAt = new Date().toISOString();
    const queue = async (): Promise<QueuedResult> => {
      await offline.enqueue({ id, kind, path, body, summary, performedAt });

      return { queued: true, commandId: id };
    };

    if (offline.knownOffline) return queue();

    try {
      return await this.send<Result>("POST", path, {
        body: { ...body, clientCommandId: id },
        signal: AbortSignal.timeout(COMMAND_TIMEOUT_MS),
      });
    } catch (caught) {
      if (!isNetworkFailure(caught)) throw caught;
      offline.noteNetworkFailure();

      return queue();
    }
  }

  /** Sends a command that was saved on the phone, exactly as it was made. */
  public sendQueued(
    path: string,
    body: Readonly<Record<string, unknown>>,
    id: string,
    performedAt: string,
  ): Promise<unknown> {
    return this.send("POST", path, {
      body: { ...body, clientCommandId: id, performedAt },
      signal: AbortSignal.timeout(COMMAND_TIMEOUT_MS * 2),
    });
  }

  /**
   * A response the caller wants as a file rather than as data. Error handling
   * still goes through the JSON path, because a refusal is JSON however the
   * success case is meant to arrive.
   */
  private async sendForBlob(
    method: "DELETE" | "GET" | "PATCH" | "POST" | "PUT",
    path: string,
    options: { readonly signal?: AbortSignal } = {},
  ): Promise<Blob> {
    const response = await this.fetchImplementation(`${this.baseUrl}${path}`, {
      method,
      credentials: "include",
      headers: { Accept: "application/json" },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });

    if (!response.ok) {
      signalExpiry(response.status, path);
      const text = await response.text();
      let parsed: unknown;

      try {
        parsed = text.length > 0 ? JSON.parse(text) : undefined;
      } catch {
        throw new ApiError(
          response.status,
          `http.${String(response.status)}`,
          "StockControl is not responding properly at the moment. Please try again.",
        );
      }

      throw toApiError(response.status, parsed);
    }

    return await response.blob();
  }

  public dashboard(signal?: AbortSignal): Promise<DashboardResponse> {
    return this.send("GET", "/dashboard", { ...(signal === undefined ? {} : { signal }) });
  }

  public listItems(
    {
      runningLow,
      ...query
    }: {
      readonly search?: string;
      readonly limit?: number;
      readonly offset?: number;
      /** Only parts that have fallen below their minimum. */
      readonly runningLow?: boolean;
    },
    signal?: AbortSignal,
  ): Promise<ItemListResponse> {
    return this.send("GET", "/items", {
      query: { ...query, ...(runningLow === true ? { runningLow: "true" } : {}) },
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public async getItem(id: string, signal?: AbortSignal): Promise<ItemDetailView> {
    const { item } = await this.send<{ item: ItemDetailView }>("GET", `/items/${id}`, {
      ...(signal === undefined ? {} : { signal }),
    });

    return item;
  }

  public async uploadItemPhoto(id: string, body: ImageUploadRequest): Promise<ItemDetailView> {
    const { item } = await this.send<{ item: ItemDetailView }>("POST", `/items/${id}/photos`, {
      body,
    });
    return item;
  }

  public async deleteItemPhoto(id: string, photoId: string): Promise<ItemDetailView> {
    const { item } = await this.send<{ item: ItemDetailView }>(
      "DELETE",
      `/items/${id}/photos/${photoId}`,
    );
    return item;
  }

  public async setItemPhotoCover(id: string, photoId: string): Promise<ItemDetailView> {
    const { item } = await this.send<{ item: ItemDetailView }>(
      "POST",
      `/items/${id}/photos/${photoId}/cover`,
    );
    return item;
  }

  public async createItem(body: CreateItemRequest): Promise<ItemDetailView> {
    const { item } = await this.send<{ item: ItemDetailView }>("POST", "/items", { body });

    return item;
  }

  /** Reads the whole spreadsheet and says what importing it would do. Saves nothing. */
  public previewItemImport(csv: string): Promise<ItemImportPreview> {
    return this.send<ItemImportPreview>("POST", "/items/import/preview", { body: { csv } });
  }

  public importItems(csv: string): Promise<ItemImportResult> {
    return this.send<ItemImportResult>("POST", "/items/import", { body: { csv } });
  }

  public async updateItem(id: string, body: UpdateItemRequest): Promise<ItemDetailView> {
    const { item } = await this.send<{ item: ItemDetailView }>("PATCH", `/items/${id}`, { body });

    return item;
  }

  /** Resolves a scanned reference, barcode or part number to its item. */
  public async lookupItem(code: string, signal?: AbortSignal): Promise<ItemDetailView> {
    const { item } = await this.send<{ item: ItemDetailView }>("GET", "/items/lookup", {
      query: { code },
      ...(signal === undefined ? {} : { signal }),
    });

    return item;
  }

  public listLocations(signal?: AbortSignal): Promise<LocationListResponse> {
    return this.send("GET", "/locations", { ...(signal === undefined ? {} : { signal }) });
  }

  public async archiveLocation(id: string): Promise<void> {
    await this.send("POST", `/locations/${id}/archive`);
  }

  public async deleteLocation(id: string): Promise<void> {
    await this.send("DELETE", `/locations/${id}`);
  }

  public searchLocations(
    query: string,
    signal?: AbortSignal,
  ): Promise<readonly LocationSearchResult[]> {
    return this.send("GET", "/locations/search", {
      query: { query },
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public listMaps(signal?: AbortSignal): Promise<readonly MapSummaryView[]> {
    return this.send("GET", "/maps", { ...(signal === undefined ? {} : { signal }) });
  }

  public getMap(mapId: string, signal?: AbortSignal): Promise<MapView> {
    return this.send("GET", `/maps/${mapId}`, { ...(signal === undefined ? {} : { signal }) });
  }

  public createMap(body: CreateMapRequest): Promise<MapView> {
    return this.send("POST", "/maps", { body });
  }

  public saveMap(mapId: string, body: SaveMapRequest): Promise<MapView> {
    return this.send("PUT", `/maps/${mapId}`, { body });
  }

  public uploadFloorPlan(mapId: string, body: UploadFloorPlanRequest): Promise<MapView> {
    return this.send("POST", `/maps/${mapId}/background`, { body });
  }

  public receive(body: {
    readonly itemId: string;
    readonly locationId: string;
    readonly quantity: string;
  }): Promise<StockOperationResponse> {
    return this.send("POST", "/stock/receive", { body });
  }

  public issue(body: {
    readonly itemId: string;
    readonly locationId: string;
    readonly quantity: string;
    readonly jobId?: string | null;
  }): Promise<StockOperationResponse> {
    return this.send("POST", "/stock/issue", { body });
  }

  public transfer(body: {
    readonly itemId: string;
    readonly fromLocationId: string;
    readonly toLocationId: string;
    readonly quantity: string;
  }): Promise<StockOperationResponse> {
    return this.send("POST", "/stock/transfer", { body });
  }

  public adjust(body: {
    readonly itemId: string;
    readonly locationId: string;
    readonly countedQuantity: string;
    readonly reason: string;
  }): Promise<StockOperationResponse> {
    return this.send("POST", "/stock/adjust", { body });
  }

  public listJobs(
    query: {
      readonly status?: JobStatus | undefined;
      readonly search?: string | undefined;
      readonly assignedTo?: string | undefined;
      readonly limit?: number | undefined;
      /** "true" puts the signed-in person's own jobs first, before any limit is applied. */
      readonly mineFirst?: "true" | undefined;
    } = {},
    signal?: AbortSignal,
  ): Promise<JobListResponse> {
    return this.send("GET", "/jobs", {
      query,
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public async assignJob(jobId: string, userId: string): Promise<JobDetailView> {
    const { job } = await this.send<{ job: JobDetailView }>("POST", `/jobs/${jobId}/assignments`, {
      body: { userId },
    });

    return job;
  }

  public async unassignJob(jobId: string, userId: string): Promise<JobDetailView> {
    const { job } = await this.send<{ job: JobDetailView }>(
      "DELETE",
      `/jobs/${jobId}/assignments/${userId}`,
    );

    return job;
  }

  public async getJob(id: string, signal?: AbortSignal): Promise<JobDetailView> {
    const { job } = await this.send<{ job: JobDetailView }>("GET", `/jobs/${id}`, {
      ...(signal === undefined ? {} : { signal }),
    });

    return job;
  }

  public async createJob(body: CreateJobRequest): Promise<JobDetailView> {
    const { job } = await this.send<{ job: JobDetailView }>("POST", "/jobs", { body });

    return job;
  }

  public async closeJob(id: string): Promise<JobDetailView> {
    const { job } = await this.send<{ job: JobDetailView }>("POST", `/jobs/${id}/close`);

    return job;
  }

  public reserve(
    jobId: string,
    body: { readonly itemId: string; readonly quantity: string },
  ): Promise<StockOperationResponse> {
    return this.send("POST", `/jobs/${jobId}/reservations`, { body });
  }

  /** Reserves what is not yet reserved and collects it all, in one step. */
  public bookOut(
    jobId: string,
    body: {
      readonly itemId: string;
      readonly sourceLocationId: string;
      readonly quantity: string;
    },
    summary = "Take stock",
  ): Promise<BookOutResponse | QueuedResult> {
    return this.sendOrQueue<BookOutResponse>("book-out", `/jobs/${jobId}/book-out`, body, summary);
  }

  /** Takes back a book-out (or a take with no job) in the seconds after it was made. */
  public undoBookOut(transactionIds: readonly string[]): Promise<StockOperationResponse> {
    return this.send("POST", "/stock/undo-book-out", { body: { transactionIds } });
  }

  public putBack(
    jobId: string,
    body: {
      readonly itemId: string;
      readonly quantity: string;
      readonly destinationLocationId: string;
    },
    summary = "Put stock back",
  ): Promise<StockOperationResponse | QueuedResult> {
    return this.sendOrQueue<StockOperationResponse>(
      "put-back",
      `/jobs/${jobId}/put-back`,
      body,
      summary,
    );
  }

  public async sendJobBack(jobId: string, reason: string): Promise<JobDetailView> {
    const { job } = await this.send<{ job: JobDetailView }>("POST", `/jobs/${jobId}/send-back`, {
      body: { reason },
    });

    return job;
  }

  public async reopenJob(jobId: string, reason: string): Promise<JobDetailView> {
    const { job } = await this.send<{ job: JobDetailView }>("POST", `/jobs/${jobId}/reopen`, {
      body: { reason },
    });

    return job;
  }

  public async finishJob(
    jobId: string,
    body: FinishJobRequest,
    summary = "Finish the job",
  ): Promise<JobDetailView | QueuedResult> {
    const result = await this.sendOrQueue<{ job: JobDetailView }>(
      "finish",
      `/jobs/${jobId}/finish`,
      { ...body },
      summary,
    );

    return isQueued(result) ? result : result.job;
  }

  /** Takes some of what is reserved for a job from a store to the job's site. */
  public collect(
    reservationId: string,
    body: { readonly sourceLocationId: string; readonly quantity: string },
    summary = "Take stock to site",
  ): Promise<StockOperationResponse | QueuedResult> {
    return this.sendOrQueue<StockOperationResponse>(
      "collect",
      `/reservations/${reservationId}/collect`,
      body,
      summary,
    );
  }

  public release(
    reservationId: string,
    body: { readonly reason: string },
  ): Promise<StockOperationResponse> {
    return this.send("POST", `/reservations/${reservationId}/release`, { body });
  }

  public listTransactions(
    query: {
      readonly itemId?: string;
      readonly jobId?: string;
      readonly actorUserId?: string;
      readonly from?: string;
      readonly to?: string;
      readonly limit?: number;
      readonly offset?: number;
    },
    signal?: AbortSignal,
  ): Promise<TransactionListResponse> {
    return this.send("GET", "/transactions", {
      query,
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public listStockRequests(
    query: {
      readonly status?: StockRequestStatus | undefined;
      readonly mine?: string | undefined;
      readonly itemId?: string | undefined;
      readonly jobId?: string | undefined;
      readonly limit?: number;
      readonly offset?: number;
    } = {},
    signal?: AbortSignal,
  ): Promise<StockRequestListResponse> {
    return this.send("GET", "/stock-requests", {
      query,
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public async createStockRequest(body: CreateStockRequestRequest): Promise<StockRequestView> {
    const { request } = await this.send<{ request: StockRequestView }>("POST", "/stock-requests", {
      body,
    });

    return request;
  }

  /** Several parts at once. Each becomes its own request, tied by a shared id. */
  public async createStockRequestBasket(
    body: CreateStockRequestBasketRequest,
  ): Promise<readonly StockRequestView[]> {
    const { requests } = await this.send<StockRequestBasketResponse>(
      "POST",
      "/stock-requests/basket",
      { body },
    );

    return requests;
  }

  public reportIssue(body: ReportIssueRequest): Promise<ReportIssueResponse> {
    return this.send("POST", "/issues", { body });
  }

  public issueReportingConfiguration(
    signal?: AbortSignal,
  ): Promise<IssueReportingConfigurationResponse> {
    return this.send("GET", "/issues/configuration", {
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public async listVans(signal?: AbortSignal): Promise<readonly VanSummaryView[]> {
    const { vans } = await this.send<VanListResponse>("GET", "/vans", {
      ...(signal === undefined ? {} : { signal }),
    });

    return vans;
  }

  public listAlerts(signal?: AbortSignal): Promise<AlertListResponse> {
    return this.send("GET", "/alerts", { ...(signal === undefined ? {} : { signal }) });
  }

  /** Marks the named alerts read, or all of them when none are named. */
  public markAlertsRead(ids?: readonly string[]): Promise<AlertListResponse> {
    return this.send("POST", "/alerts/read", { body: ids === undefined ? {} : { ids } });
  }

  public getAlertPreferences(signal?: AbortSignal): Promise<AlertPreferencesResponse> {
    return this.send("GET", "/alerts/preferences", {
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public setAlertPreference(kind: AlertKind, enabled: boolean): Promise<AlertPreferencesResponse> {
    return this.send("PUT", "/alerts/preferences", {
      body: { preferences: [{ kind, enabled }] },
    });
  }

  public async listStocktakes(signal?: AbortSignal): Promise<readonly StocktakeSummaryView[]> {
    const { stocktakes } = await this.send<StocktakeListResponse>("GET", "/stocktakes", {
      ...(signal === undefined ? {} : { signal }),
    });

    return stocktakes;
  }

  public async stocktakesUnderCount(
    signal?: AbortSignal,
  ): Promise<readonly StocktakeUnderCountView[]> {
    const { underCount } = await this.send<StocktakeUnderCountResponse>(
      "GET",
      "/stocktakes/under-count",
      { ...(signal === undefined ? {} : { signal }) },
    );

    return underCount;
  }

  public async getStocktake(id: string, signal?: AbortSignal): Promise<StocktakeDetailView> {
    const { stocktake } = await this.send<StocktakeResponse>("GET", `/stocktakes/${id}`, {
      ...(signal === undefined ? {} : { signal }),
    });

    return stocktake;
  }

  public async startStocktake(locationId: string): Promise<StocktakeDetailView> {
    const { stocktake } = await this.send<StocktakeResponse>("POST", "/stocktakes", {
      body: { locationId },
    });

    return stocktake;
  }

  public setStocktakeCount(
    id: string,
    itemId: string,
    quantity: string,
  ): Promise<SetStocktakeCountResponse> {
    return this.send("PUT", `/stocktakes/${id}/lines/${itemId}`, { body: { quantity } });
  }

  public async finishStocktake(id: string): Promise<StocktakeDetailView> {
    const { stocktake } = await this.send<StocktakeResponse>("POST", `/stocktakes/${id}/finish`, {
      body: {},
    });

    return stocktake;
  }

  public async recountStocktake(
    id: string,
    itemIds: readonly string[],
  ): Promise<StocktakeDetailView> {
    const { stocktake } = await this.send<StocktakeResponse>("POST", `/stocktakes/${id}/recount`, {
      body: { itemIds },
    });

    return stocktake;
  }

  public async postStocktake(
    id: string,
    itemIds: readonly string[],
    note: string | null,
  ): Promise<StocktakeDetailView> {
    const { stocktake } = await this.send<StocktakeResponse>("POST", `/stocktakes/${id}/post`, {
      body: { itemIds, note },
    });

    return stocktake;
  }

  public async cancelStocktake(id: string): Promise<StocktakeDetailView> {
    const { stocktake } = await this.send<StocktakeResponse>("POST", `/stocktakes/${id}/cancel`, {
      body: {},
    });

    return stocktake;
  }

  public async getVan(id: string, signal?: AbortSignal): Promise<VanDetailView> {
    const { van } = await this.send<VanResponse>("GET", `/vans/${id}`, {
      ...(signal === undefined ? {} : { signal }),
    });

    return van;
  }

  public async createVan(body: {
    readonly name: string;
    readonly copyLevelsFromVanId?: string | null;
  }): Promise<VanDetailView> {
    const { van } = await this.send<VanResponse>("POST", "/vans", { body });

    return van;
  }

  public async updateVan(
    id: string,
    body: { readonly name?: string; readonly isActive?: boolean },
  ): Promise<VanDetailView> {
    const { van } = await this.send<VanResponse>("PATCH", `/vans/${id}`, { body });

    return van;
  }

  public async setVanDrivers(id: string, userIds: readonly string[]): Promise<VanDetailView> {
    const { van } = await this.send<VanResponse>("PUT", `/vans/${id}/drivers`, {
      body: { userIds },
    });

    return van;
  }

  public async listReports(signal?: AbortSignal): Promise<readonly ReportSummary[]> {
    const { reports } = await this.send<{ reports: readonly ReportSummary[] }>("GET", "/reports", {
      ...(signal === undefined ? {} : { signal }),
    });

    return reports;
  }

  public async runReport(
    id: ReportId,
    query: ReportQuery = {},
    signal?: AbortSignal,
  ): Promise<ReportView> {
    const { report } = await this.send<{ report: ReportView }>("GET", `/reports/${id}`, {
      query: { ...query },
      ...(signal === undefined ? {} : { signal }),
    });

    return report;
  }

  public async listSuppliers(signal?: AbortSignal): Promise<readonly SupplierView[]> {
    const { suppliers } = await this.send<SupplierListResponse>("GET", "/suppliers", {
      ...(signal === undefined ? {} : { signal }),
    });

    return suppliers;
  }

  public async getSupplier(id: string, signal?: AbortSignal): Promise<SupplierDetailView> {
    const { supplier } = await this.send<SupplierResponse>("GET", `/suppliers/${id}`, {
      ...(signal === undefined ? {} : { signal }),
    });

    return supplier;
  }

  public async createSupplier(body: CreateSupplierRequest): Promise<SupplierDetailView> {
    const { supplier } = await this.send<SupplierResponse>("POST", "/suppliers", { body });

    return supplier;
  }

  public async updateSupplier(
    id: string,
    body: UpdateSupplierRequest,
  ): Promise<SupplierDetailView> {
    const { supplier } = await this.send<SupplierResponse>("PATCH", `/suppliers/${id}`, { body });

    return supplier;
  }

  public async addSupplierPack(
    supplierId: string,
    itemId: string,
    body: SupplierPackRequest,
  ): Promise<SupplierDetailView> {
    const { supplier } = await this.send<SupplierResponse>(
      "POST",
      `/suppliers/${supplierId}/items/${itemId}/packs`,
      { body },
    );

    return supplier;
  }

  public async updateSupplierPack(
    supplierId: string,
    packId: string,
    body: SupplierPackRequest,
  ): Promise<SupplierDetailView> {
    const { supplier } = await this.send<SupplierResponse>(
      "PATCH",
      `/suppliers/${supplierId}/packs/${packId}`,
      { body },
    );

    return supplier;
  }

  public async removeSupplierPack(supplierId: string, packId: string): Promise<SupplierDetailView> {
    const { supplier } = await this.send<SupplierResponse>(
      "DELETE",
      `/suppliers/${supplierId}/packs/${packId}`,
    );

    return supplier;
  }

  public getOrderSuggestions(signal?: AbortSignal): Promise<OrderSuggestionsResponse> {
    return this.send("GET", "/purchasing/suggestions", {
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public async listPurchaseOrders(
    query: { readonly status?: PurchaseOrderStatus; readonly supplierId?: string } = {},
    signal?: AbortSignal,
  ): Promise<readonly PurchaseOrderSummaryView[]> {
    const { orders } = await this.send<PurchaseOrderListResponse>("GET", "/purchase-orders", {
      query,
      ...(signal === undefined ? {} : { signal }),
    });

    return orders;
  }

  public async getPurchaseOrder(
    id: string,
    signal?: AbortSignal,
  ): Promise<PurchaseOrderDetailView> {
    const { order } = await this.send<PurchaseOrderResponse>("GET", `/purchase-orders/${id}`, {
      ...(signal === undefined ? {} : { signal }),
    });

    return order;
  }

  public async createPurchaseOrder(
    body: CreatePurchaseOrderRequest,
  ): Promise<PurchaseOrderDetailView> {
    const { order } = await this.send<PurchaseOrderResponse>("POST", "/purchase-orders", { body });

    return order;
  }

  /** One draft per supplier in a single step. */
  public async createPurchaseOrders(
    orders: readonly CreatePurchaseOrderRequest[],
  ): Promise<readonly PurchaseOrderSummaryView[]> {
    const response = await this.send<PurchaseOrderListResponse>("POST", "/purchase-orders/batch", {
      body: { orders },
    });

    return response.orders;
  }

  public async updatePurchaseOrder(
    id: string,
    body: UpdatePurchaseOrderRequest,
  ): Promise<PurchaseOrderDetailView> {
    const { order } = await this.send<PurchaseOrderResponse>("PATCH", `/purchase-orders/${id}`, {
      body,
    });

    return order;
  }

  // ---- Supplier invoices. Uploading and editing are free; only readInvoice calls the AI provider ----

  public async listInvoices(
    query: {
      readonly status?: InvoicePaymentStatus;
      readonly search?: string;
      readonly overdue?: boolean;
    } = {},
    signal?: AbortSignal,
  ): Promise<readonly InvoiceSummaryView[]> {
    const { invoices } = await this.send<InvoiceListResponse>("GET", "/invoices", {
      query: {
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.search === undefined || query.search === "" ? {} : { search: query.search }),
        ...(query.overdue === true ? { overdue: "true" } : {}),
      },
      ...(signal === undefined ? {} : { signal }),
    });

    return invoices;
  }

  public getOrderInvoices(orderId: string, signal?: AbortSignal): Promise<OrderInvoicesResponse> {
    return this.send("GET", `/purchase-orders/${orderId}/invoices`, {
      ...(signal === undefined ? {} : { signal }),
    });
  }

  /** An invoice with no document: its figures are typed in. Free, and never read by the AI provider. */
  public async createTypedInvoice(orderId: string): Promise<InvoiceDetailView> {
    const { invoice } = await this.send<InvoiceResponse>(
      "POST",
      `/purchase-orders/${orderId}/invoices/typed`,
      { body: {} },
    );

    return invoice;
  }

  public async attachInvoiceFile(
    invoiceId: string,
    body: InvoiceUploadRequest,
  ): Promise<InvoiceDetailView> {
    const { invoice } = await this.send<InvoiceResponse>("POST", `/invoices/${invoiceId}/file`, {
      body,
    });

    return invoice;
  }

  public async uploadInvoice(
    orderId: string,
    body: InvoiceUploadRequest,
  ): Promise<InvoiceDetailView> {
    const { invoice } = await this.send<InvoiceResponse>(
      "POST",
      `/purchase-orders/${orderId}/invoices`,
      { body },
    );

    return invoice;
  }

  public async getInvoice(id: string, signal?: AbortSignal): Promise<InvoiceDetailView> {
    const { invoice } = await this.send<InvoiceResponse>("GET", `/invoices/${id}`, {
      ...(signal === undefined ? {} : { signal }),
    });

    return invoice;
  }

  /** The one paid press on this page: sends the document to the AI provider. */
  public readInvoice(id: string): Promise<ReadInvoiceResponse> {
    return this.send("POST", `/invoices/${id}/read`);
  }

  public async updateInvoice(id: string, body: UpdateInvoiceRequest): Promise<InvoiceDetailView> {
    const { invoice } = await this.send<InvoiceResponse>("PUT", `/invoices/${id}`, { body });

    return invoice;
  }

  public async setInvoicePayment(
    id: string,
    body: UpdateInvoicePaymentRequest,
  ): Promise<InvoiceDetailView> {
    const { invoice } = await this.send<InvoiceResponse>("PUT", `/invoices/${id}/payment`, {
      body,
    });

    return invoice;
  }

  public async useInvoiceLinePrice(id: string, lineId: string): Promise<InvoiceDetailView> {
    const { invoice } = await this.send<InvoiceResponse>(
      "POST",
      `/invoices/${id}/lines/${lineId}/use-price`,
    );

    return invoice;
  }

  public async markPurchaseOrderSent(id: string): Promise<PurchaseOrderDetailView> {
    const { order } = await this.send<PurchaseOrderResponse>("POST", `/purchase-orders/${id}/send`);

    return order;
  }

  public async cancelPurchaseOrder(id: string): Promise<PurchaseOrderDetailView> {
    const { order } = await this.send<PurchaseOrderResponse>(
      "POST",
      `/purchase-orders/${id}/cancel`,
    );

    return order;
  }

  public async receivePurchaseOrder(
    id: string,
    body: ReceiveAgainstOrderRequest,
  ): Promise<PurchaseOrderDetailView> {
    const { order } = await this.send<PurchaseOrderResponse>(
      "POST",
      `/purchase-orders/${id}/receive`,
      { body },
    );

    return order;
  }

  public async setVanLevels(id: string, levels: readonly VanLevelInput[]): Promise<VanDetailView> {
    const { van } = await this.send<VanResponse>("PUT", `/vans/${id}/levels`, {
      body: { levels },
    });

    return van;
  }

  public async approveStockRequest(
    id: string,
    body: {
      readonly quantity?: string;
      readonly decisionNote?: string | null;
      readonly sourceLocationId?: string;
    } = {},
  ): Promise<StockRequestView> {
    const { request } = await this.send<{ request: StockRequestView }>(
      "POST",
      `/stock-requests/${id}/approve`,
      { body },
    );

    return request;
  }

  public async rejectStockRequest(id: string, decisionNote: string): Promise<StockRequestView> {
    const { request } = await this.send<{ request: StockRequestView }>(
      "POST",
      `/stock-requests/${id}/reject`,
      { body: { decisionNote } },
    );

    return request;
  }

  public async cancelStockRequest(id: string): Promise<StockRequestView> {
    const { request } = await this.send<{ request: StockRequestView }>(
      "POST",
      `/stock-requests/${id}/cancel`,
    );

    return request;
  }

  public listUsers(signal?: AbortSignal): Promise<UserListResponse> {
    return this.send("GET", "/users", { ...(signal === undefined ? {} : { signal }) });
  }

  public async createUser(body: CreateUserRequest): Promise<UserView> {
    const { user } = await this.send<{ user: UserView }>("POST", "/users", { body });

    return user;
  }

  public async updateUser(id: string, body: UpdateUserRequest): Promise<UserView> {
    const { user } = await this.send<{ user: UserView }>("PATCH", `/users/${id}`, { body });

    return user;
  }

  public async uploadProfilePhoto(id: string, body: ImageUploadRequest): Promise<UserView> {
    const { user } = await this.send<{ user: UserView }>("POST", `/users/${id}/profile-photo`, {
      body,
    });
    return user;
  }

  public async deleteProfilePhoto(id: string): Promise<UserView> {
    const { user } = await this.send<{ user: UserView }>("DELETE", `/users/${id}/profile-photo`);
    return user;
  }

  public async deleteUser(id: string): Promise<void> {
    await this.send("DELETE", `/users/${id}`);
  }

  /** Changing your own password. Signs out every other session on success. */
  public async changePassword(body: ChangePasswordRequest): Promise<void> {
    await this.send("POST", "/auth/password", { body });
  }

  /** An Admin setting a password for somebody who cannot sign in. */
  public async resetUserPassword(id: string, body: ResetPasswordRequest): Promise<UserView> {
    const { user } = await this.send<{ user: UserView }>("POST", `/users/${id}/password`, { body });

    return user;
  }

  /**
   * A copy of everything held about one person, for a subject access request.
   *
   * Returned as a blob rather than parsed. The browser hands it straight to
   * the person as a file, and there is nothing this client would do with the
   * shape of it in between.
   */
  public async personalDataExport(id: string, signal?: AbortSignal): Promise<Blob> {
    return await this.sendForBlob("GET", `/users/${id}/personal-data`, {
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public userActivity(id: string, signal?: AbortSignal): Promise<UserActivityResponse> {
    return this.send("GET", `/users/${id}/activity`, {
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public listMcpActivity(
    query: McpActivityQuery = {},
    signal?: AbortSignal,
  ): Promise<McpActivityListResponse> {
    return this.send("GET", "/mcp-activity", {
      query,
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public getSecurityOverview(
    days: ActivityLogWindow,
    signal?: AbortSignal,
  ): Promise<SecurityOverviewResponse> {
    return this.send("GET", "/activity-log/security", {
      query: { days },
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public listAuditEvents(
    query: AuditEventQuery = {},
    signal?: AbortSignal,
  ): Promise<AuditEventListResponse> {
    return this.send("GET", "/activity-log/audit", {
      query,
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public getActivityUsage(days: ActivityLogWindow, signal?: AbortSignal): Promise<UsageResponse> {
    return this.send("GET", "/activity-log/usage", {
      query: { days },
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public getUsagePreference(signal?: AbortSignal): Promise<UsagePreference> {
    return this.send("GET", "/usage-statistics/preference", {
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public setUsagePreference(change: {
    readonly enabled?: boolean;
    readonly noticeSeen?: true;
  }): Promise<UsagePreference> {
    return this.send("PUT", "/usage-statistics/preference", { body: change });
  }

  public recordUsage(batch: UsageEventBatch, keepalive = false): Promise<{ recorded: number }> {
    return this.send("POST", "/usage-statistics/events", { body: batch, keepalive });
  }

  public getUsageStatistics(
    days: UsageStatisticsWindow,
    audience: UsageStatisticsAudience,
    signal?: AbortSignal,
  ): Promise<UsageStatisticsResponse> {
    return this.send("GET", "/usage-statistics/report", {
      query: { days, audience },
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public getOwnSignIns(signal?: AbortSignal): Promise<OwnSignInsResponse> {
    return this.send("GET", "/activity-log/mine", {
      ...(signal === undefined ? {} : { signal }),
    });
  }

  /** From our own ledger, so it answers quickly; hosting is a separate request. */
  public getBillingAi(signal?: AbortSignal): Promise<BillingAiResponse> {
    return this.send("GET", "/billing/ai", { ...(signal === undefined ? {} : { signal }) });
  }

  public getBillingRailway(refresh = false, signal?: AbortSignal): Promise<BillingRailwayResponse> {
    return this.send("GET", "/billing/railway", {
      ...(refresh ? { query: { refresh: "true" } } : {}),
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public listMcpConnections(signal?: AbortSignal): Promise<McpConnectionListResponse> {
    return this.send("GET", "/mcp-activity/connections", {
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public async revokeMcpConnection(grantId: string): Promise<void> {
    await this.send("POST", `/mcp-activity/connections/${grantId}/revoke`);
  }

  // ---- Assisted stock capture, specification section 10 --------------------

  public async startCaptureBatch(body: StartCaptureBatchRequest): Promise<StockCaptureBatchView> {
    const { batch } = await this.send<{ batch: StockCaptureBatchView }>(
      "POST",
      "/stock-capture/batches",
      { body },
    );
    return batch;
  }

  public async getCaptureBatch(
    batchId: string,
    signal?: AbortSignal,
  ): Promise<StockCaptureBatchView> {
    const { batch } = await this.send<{ batch: StockCaptureBatchView }>(
      "GET",
      `/stock-capture/batches/${batchId}`,
      { ...(signal === undefined ? {} : { signal }) },
    );
    return batch;
  }

  /** The person's open intakes and the ones they finished recently, newest first. */
  public async listCaptureIntakes(signal?: AbortSignal): Promise<readonly CaptureIntakeSummary[]> {
    const { intakes } = await this.send<CaptureIntakeListResponse>(
      "GET",
      "/stock-capture/intakes",
      { ...(signal === undefined ? {} : { signal }) },
    );
    return intakes;
  }

  public async updateCaptureBatch(
    batchId: string,
    body: UpdateCaptureBatchRequest,
  ): Promise<StockCaptureBatchView> {
    const { batch } = await this.send<{ batch: StockCaptureBatchView }>(
      "PATCH",
      `/stock-capture/batches/${batchId}`,
      { body },
    );
    return batch;
  }

  public async completeCaptureBatch(batchId: string): Promise<StockCaptureBatchView> {
    const { batch } = await this.send<{ batch: StockCaptureBatchView }>(
      "POST",
      `/stock-capture/batches/${batchId}/complete`,
    );
    return batch;
  }

  public async getOpenCaptureBatch(signal?: AbortSignal): Promise<StockCaptureBatchView | null> {
    const { batch } = await this.send<{ batch: StockCaptureBatchView | null }>(
      "GET",
      "/stock-capture/batches/open",
      { ...(signal === undefined ? {} : { signal }) },
    );
    return batch;
  }

  public async getCaptureQueueSummary(signal?: AbortSignal): Promise<StockCaptureQueueSummary> {
    const { queue } = await this.send<{ queue: StockCaptureQueueSummary }>(
      "GET",
      "/stock-capture/queue-summary",
      { ...(signal === undefined ? {} : { signal }) },
    );
    return queue;
  }

  public startCaptureSession(body: StartRecognitionSessionRequest): Promise<{
    readonly session: RecognitionSessionSummaryView;
    readonly exactItemId: string | null;
  }> {
    return this.send("POST", "/stock-capture/sessions", { body });
  }

  public async getCaptureSession(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<RecognitionSessionView> {
    const { session } = await this.send<{ session: RecognitionSessionView }>(
      "GET",
      `/stock-capture/sessions/${sessionId}`,
      { ...(signal === undefined ? {} : { signal }) },
    );
    return session;
  }

  public requestCaptureUploads(
    sessionId: string,
    body: RequestCaptureUploadsRequest,
  ): Promise<CaptureUploadGrantResponse> {
    return this.send("POST", `/stock-capture/sessions/${sessionId}/uploads`, { body });
  }

  public async completeCaptureUploads(
    sessionId: string,
    body: CompleteCaptureUploadsRequest,
  ): Promise<RecognitionSessionSummaryView> {
    const { session } = await this.send<{ session: RecognitionSessionSummaryView }>(
      "POST",
      `/stock-capture/sessions/${sessionId}/uploads/complete`,
      { body },
    );
    return session;
  }

  public async cancelCaptureSession(sessionId: string): Promise<RecognitionSessionSummaryView> {
    const { session } = await this.send<{ session: RecognitionSessionSummaryView }>(
      "POST",
      `/stock-capture/sessions/${sessionId}/cancel`,
    );
    return session;
  }

  public commitCaptureEntry(
    batchId: string,
    body: CommitCaptureEntryRequest,
  ): Promise<CommitCaptureEntryResponse> {
    return this.send("POST", `/stock-capture/batches/${batchId}/entries`, { body });
  }

  // ---- AI assistant. The only paid call is sending a message, and only a press does that ----

  /** Free: reads configuration and this month's recorded spend and calls nobody. */
  public aiStatus(signal?: AbortSignal): Promise<AiStatusResponse> {
    return this.send("GET", "/ai/status", { ...(signal === undefined ? {} : { signal }) });
  }

  public assistantConversations(signal?: AbortSignal): Promise<AssistantConversationListResponse> {
    return this.send("GET", "/assistant/conversations", {
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public assistantConversation(
    id: string,
    signal?: AbortSignal,
  ): Promise<AssistantConversationView> {
    return this.send("GET", `/assistant/conversations/${encodeURIComponent(id)}`, {
      ...(signal === undefined ? {} : { signal }),
    });
  }

  public async assistantDeleteConversation(id: string): Promise<void> {
    await this.sendForNothing("DELETE", `/assistant/conversations/${encodeURIComponent(id)}`);
  }

  /** Free: confirming or cancelling a proposed change makes no provider call. */
  public assistantDecide(
    actionId: string,
    decision: "confirm" | "cancel",
  ): Promise<AssistantActionView> {
    return this.send("POST", `/assistant/actions/${encodeURIComponent(actionId)}/${decision}`);
  }

  /**
   * Sends one message and hands every server-sent event to `onEvent` as it
   * arrives. Resolves when the stream ends; rejects with an `ApiError` when the
   * message was refused before a stream began. Aborting `signal` closes the
   * connection, which is what stops the provider call on the server.
   */
  public async assistantSend(
    body: AssistantSendRequest,
    onEvent: (event: AssistantStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const response = await this.fetchImplementation(`${this.baseUrl}/assistant/messages`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "text/event-stream", "Content-Type": "application/json" },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });

    if (!response.ok) {
      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = text.length > 0 ? JSON.parse(text) : undefined;
      } catch {
        throw new ApiError(
          response.status,
          `http.${String(response.status)}`,
          "StockControl is not responding properly at the moment. Please try again.",
        );
      }
      throw toApiError(response.status, parsed);
    }

    const reader = response.body?.getReader();
    if (reader === undefined) {
      throw new ApiError(
        response.status,
        "response.unreadable",
        "StockControl sent a reply this app could not read. Please try again.",
      );
    }

    const decoder = new TextDecoder();
    let buffer = "";
    const handle = (block: string): void => {
      const data = block
        .split(/\r?\n/u)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /u, ""))
        .join("\n");
      if (data.length === 0) return;
      try {
        onEvent(JSON.parse(data) as AssistantStreamEvent);
      } catch {
        // A piece that is not JSON is a proxy's doing, not the assistant's.
      }
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (value !== undefined) buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split(/\r?\n\r?\n/u);
      buffer = blocks.pop() ?? "";
      blocks.forEach(handle);
      if (done) break;
    }
    if (buffer.trim().length > 0) handle(buffer);
  }

  private async sendForNothing(method: "DELETE" | "POST", path: string): Promise<void> {
    const response = await this.fetchImplementation(`${this.baseUrl}${path}`, {
      method,
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (response.ok) return;
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text.length > 0 ? JSON.parse(text) : undefined;
    } catch {
      throw new ApiError(
        response.status,
        `http.${String(response.status)}`,
        "StockControl is not responding properly at the moment. Please try again.",
      );
    }
    throw toApiError(response.status, parsed);
  }
}

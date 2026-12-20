import { Body, Controller, Get, Inject, Param, Post, Put, Query, Req, Res } from "@nestjs/common";
import type {
  InvoiceLineInput,
  InvoiceListResponse,
  InvoicePaymentStatus,
  InvoiceResponse,
  InvoiceUploadRequest,
  OrderInvoicesResponse,
  ReadInvoiceResponse,
  UpdateInvoicePaymentRequest,
  UpdateInvoiceRequest,
} from "@stockcontrol/contracts";
import {
  MAX_INVOICE_LINES,
  invoicePaymentStatuses,
  validationFailed,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyReply, FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { requireCapability } from "../auth/request-context";
import {
  bodyOf,
  isUuid,
  readBoundedArray,
  readClearableText,
  requireText,
  requireUuidParameter,
  singleQueryValue,
  type Body as RequestBody,
} from "../inventory/request-parsing";
import { attachmentDisposition, inlineDisposition } from "../media/content-disposition";
import { isInvoiceMediaType } from "./invoice-files";
import type { InvoicesService } from "./invoices.service";

/** Clearable text that keeps "absent" apart from "blank": absent leaves a field alone. */
const clearable = (body: RequestBody, field: string): { [key: string]: string | null } =>
  body[field] === undefined ? {} : { [field]: readClearableText(body, field) ?? null };

function paymentStatusOf(value: string | undefined): InvoicePaymentStatus | undefined {
  if (value === undefined || value.length === 0) return undefined;
  const status = invoicePaymentStatuses.find((candidate) => candidate === value);
  if (status === undefined) {
    throw new ApplicationFailureException(validationFailed({ status: ["Choose a status."] }));
  }
  return status;
}

function linesOf(body: RequestBody): readonly InvoiceLineInput[] | undefined {
  if (body["lines"] === undefined) return undefined;
  return readBoundedArray(body, "lines", MAX_INVOICE_LINES).map((raw) => {
    const line = bodyOf(raw);
    const orderLineId = line["orderLineId"];
    if (orderLineId !== undefined && orderLineId !== null && !isUuid(orderLineId)) {
      throw new ApplicationFailureException(
        validationFailed({ lines: ["Choose each match from the list."] }),
      );
    }
    return {
      description: typeof line["description"] === "string" ? line["description"] : "",
      ...clearable(line, "supplierReference"),
      ...clearable(line, "quantity"),
      ...clearable(line, "unitPrice"),
      ...clearable(line, "lineTotal"),
      orderLineId: typeof orderLineId === "string" ? orderLineId.toLowerCase() : null,
    };
  });
}

function uploadOf(body: RequestBody): InvoiceUploadRequest {
  const mediaType = body["mediaType"];
  if (!isInvoiceMediaType(mediaType)) {
    throw new ApplicationFailureException(
      validationFailed({ mediaType: ["Use a JPEG or PNG picture, or a PDF."] }),
    );
  }
  return {
    originalFileName: requireText(body, "originalFileName", "a file name"),
    mediaType,
    contentBase64: requireText(body, "contentBase64", "the file"),
  };
}

function updateOf(body: RequestBody): UpdateInvoiceRequest {
  const lines = linesOf(body);
  return {
    ...clearable(body, "invoiceNumber"),
    ...clearable(body, "invoiceDate"),
    ...clearable(body, "dueOn"),
    ...clearable(body, "netTotal"),
    ...clearable(body, "vatTotal"),
    ...clearable(body, "grossTotal"),
    ...clearable(body, "note"),
    ...(lines === undefined ? {} : { lines }),
    ...(typeof body["checked"] === "boolean" ? { checked: body["checked"] } : {}),
  };
}

/** Supplier invoices carry prices and what the business owes, so all of it is Office and Admin. */
@Controller()
export class InvoicesController {
  public constructor(
    @Inject(API_TOKENS.invoicesService) private readonly invoices: InvoicesService,
  ) {}

  @Get("invoices")
  public async list(
    @Req() request: FastifyRequest,
    @Query("status") rawStatus?: unknown,
    @Query("orderId") rawOrderId?: unknown,
    @Query("supplierId") rawSupplierId?: unknown,
    @Query("search") rawSearch?: unknown,
    @Query("overdue") rawOverdue?: unknown,
  ): Promise<InvoiceListResponse> {
    requireCapability(request, "managePurchasing");
    const orderId = singleQueryValue(rawOrderId, "orderId");
    const supplierId = singleQueryValue(rawSupplierId, "supplierId");
    return {
      invoices: await this.invoices.list({
        status: paymentStatusOf(singleQueryValue(rawStatus, "status")),
        orderId:
          orderId === undefined || orderId.length === 0
            ? undefined
            : requireUuidParameter(orderId, "order"),
        supplierId:
          supplierId === undefined || supplierId.length === 0
            ? undefined
            : requireUuidParameter(supplierId, "supplier"),
        search: singleQueryValue(rawSearch, "search"),
        overdueOnly: singleQueryValue(rawOverdue, "overdue") === "true",
      }),
    };
  }

  @Get("purchase-orders/:id/invoices")
  public async forOrder(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<OrderInvoicesResponse> {
    requireCapability(request, "managePurchasing");
    return this.invoices.forOrder(requireUuidParameter(id, "order"));
  }

  /** The upload is free. Nothing is sent to the AI provider until somebody presses Read this invoice. */
  @Post("purchase-orders/:id/invoices")
  public async upload(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<InvoiceResponse> {
    const actor = requireCapability(request, "managePurchasing");
    return {
      invoice: await this.invoices.upload(
        requireUuidParameter(id, "order"),
        actor,
        uploadOf(bodyOf(rawBody)),
      ),
    };
  }

  /** An invoice with no document behind it: typed in, free, and never read by the AI provider. */
  @Post("purchase-orders/:id/invoices/typed")
  public async typed(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<InvoiceResponse> {
    const actor = requireCapability(request, "managePurchasing");
    return { invoice: await this.invoices.createTyped(requireUuidParameter(id, "order"), actor) };
  }

  /** Adds the photo or PDF to an invoice that was typed in first. */
  @Post("invoices/:id/file")
  public async attach(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<InvoiceResponse> {
    requireCapability(request, "managePurchasing");
    return {
      invoice: await this.invoices.attachFile(
        requireUuidParameter(id, "invoice"),
        uploadOf(bodyOf(rawBody)),
      ),
    };
  }

  @Get("invoices/:id")
  public async detail(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<InvoiceResponse> {
    requireCapability(request, "managePurchasing");
    return { invoice: await this.invoices.detail(requireUuidParameter(id, "invoice")) };
  }

  @Get("invoices/:id/file")
  public async file(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Res() reply: FastifyReply,
  ): Promise<FastifyReply> {
    requireCapability(request, "managePurchasing");
    const file = await this.invoices.file(requireUuidParameter(id, "invoice"));
    return reply
      .type(file.mediaType)
      .header(
        "content-disposition",
        file.mediaType === "application/pdf"
          ? attachmentDisposition(file.fileName)
          : inlineDisposition(file.fileName),
      )
      .header("cache-control", "private, no-store")
      .header("x-content-type-options", "nosniff")
      .send(file.bytes);
  }

  /** The only route that spends money. It is a POST that a person sends by pressing the button. */
  @Post("invoices/:id/read")
  public async read(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<ReadInvoiceResponse> {
    const actor = requireCapability(request, "managePurchasing");
    return this.invoices.read(requireUuidParameter(id, "invoice"), actor);
  }

  @Put("invoices/:id")
  public async update(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<InvoiceResponse> {
    const actor = requireCapability(request, "managePurchasing");
    return {
      invoice: await this.invoices.update(
        requireUuidParameter(id, "invoice"),
        actor,
        updateOf(bodyOf(rawBody)),
      ),
    };
  }

  @Put("invoices/:id/payment")
  public async setPayment(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<InvoiceResponse> {
    requireCapability(request, "managePurchasing");
    const body = bodyOf(rawBody);
    const status = paymentStatusOf(
      typeof body["paymentStatus"] === "string" ? body["paymentStatus"] : "",
    );
    if (status === undefined) {
      throw new ApplicationFailureException(
        validationFailed({ paymentStatus: ["Choose a status."] }),
      );
    }
    const input: UpdateInvoicePaymentRequest = {
      paymentStatus: status,
      ...clearable(body, "paidAmount"),
      ...clearable(body, "paidOn"),
    };
    return {
      invoice: await this.invoices.setPayment(requireUuidParameter(id, "invoice"), input),
    };
  }

  @Post("invoices/:id/lines/:lineId/use-price")
  public async usePrice(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Param("lineId") lineId: string,
  ): Promise<InvoiceResponse> {
    requireCapability(request, "managePurchasing");
    return {
      invoice: await this.invoices.usePrice(
        requireUuidParameter(id, "invoice"),
        requireUuidParameter(lineId, "line"),
      ),
    };
  }
}

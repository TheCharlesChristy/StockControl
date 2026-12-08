import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import type {
  CreatePurchaseOrderRequest,
  OrderLineInput,
  OrderSuggestionsResponse,
  PurchaseOrderListResponse,
  PurchaseOrderResponse,
  PurchaseOrderStatus,
  SupplierListResponse,
  SupplierResponse,
} from "@stockcontrol/contracts";
import { MAX_ORDER_LINES, purchaseOrderStatuses, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { currentUser, requireCapability } from "../auth/request-context";
import {
  bodyOf,
  isUuid,
  readBoundedArray,
  readClearableText,
  requireText,
  requireUuid,
  requireUuidParameter,
  singleQueryValue,
  type Body as RequestBody,
} from "../inventory/request-parsing";
import type { PurchasingService } from "./purchasing.service";

const MAX_BATCH = 50;

function stringField(body: RequestBody, field: string): string | undefined {
  const value = body[field];

  return typeof value === "string" ? value : undefined;
}

/** A line is untrusted input however the contract types it, so it is read, not believed. */
function linesOf(body: RequestBody, field: string): readonly OrderLineInput[] {
  return readBoundedArray(body, field, MAX_ORDER_LINES).map((raw) => {
    const line = bodyOf(raw);
    const itemId = line["itemId"];

    if (!isUuid(itemId)) {
      throw new ApplicationFailureException(
        validationFailed({ [field]: ["Choose each part from the list."] }),
      );
    }

    const price = line["unitPrice"];

    return {
      itemId: itemId.toLowerCase(),
      quantity: stringField(line, "quantity") ?? "",
      ...(price === undefined
        ? {}
        : { unitPrice: typeof price === "string" && price.trim().length > 0 ? price : null }),
    };
  });
}

function orderOf(body: RequestBody): CreatePurchaseOrderRequest {
  return {
    supplierId: requireUuid(body, "supplierId", "a supplier"),
    ...(body["expectedOn"] === undefined
      ? {}
      : { expectedOn: readClearableText(body, "expectedOn") ?? null }),
    ...(body["note"] === undefined ? {} : { note: readClearableText(body, "note") ?? null }),
    lines: linesOf(body, "lines"),
  };
}

function statusOf(value: string | undefined): PurchaseOrderStatus | undefined {
  if (value === undefined || value.length === 0) return undefined;

  const status = purchaseOrderStatuses.find((candidate) => candidate === value);

  if (status === undefined) {
    throw new ApplicationFailureException(validationFailed({ status: ["Choose a status."] }));
  }

  return status;
}

/** Everything here is Office and Admin: prices and suppliers are not an engineer's business. */
@Controller()
export class PurchasingController {
  public constructor(
    @Inject(API_TOKENS.purchasingService) private readonly purchasing: PurchasingService,
  ) {}

  @Get("suppliers")
  public async listSuppliers(@Req() request: FastifyRequest): Promise<SupplierListResponse> {
    requireCapability(request, "managePurchasing");

    return { suppliers: await this.purchasing.listSuppliers() };
  }

  @Get("suppliers/:id")
  public async supplier(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<SupplierResponse> {
    requireCapability(request, "managePurchasing");

    return { supplier: await this.purchasing.supplierDetail(requireUuidParameter(id, "supplier")) };
  }

  @Post("suppliers")
  public async createSupplier(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<SupplierResponse> {
    requireCapability(request, "managePurchasing");
    const body = bodyOf(rawBody);

    return {
      supplier: await this.purchasing.createSupplier({
        name: requireText(body, "name", "the supplier's name"),
        ...this.contactFields(body),
      }),
    };
  }

  @Patch("suppliers/:id")
  public async updateSupplier(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<SupplierResponse> {
    requireCapability(request, "managePurchasing");
    const body = bodyOf(rawBody);
    const name = stringField(body, "name");
    const isActive = body["isActive"];

    return {
      supplier: await this.purchasing.updateSupplier(requireUuidParameter(id, "supplier"), {
        ...(name === undefined ? {} : { name }),
        ...this.contactFields(body),
        ...(typeof isActive === "boolean" ? { isActive } : {}),
      }),
    };
  }

  private contactFields(body: RequestBody): {
    contactName?: string | null;
    email?: string | null;
    phone?: string | null;
    notes?: string | null;
  } {
    return {
      ...("contactName" in body
        ? { contactName: readClearableText(body, "contactName") ?? null }
        : {}),
      ...("email" in body ? { email: readClearableText(body, "email") ?? null } : {}),
      ...("phone" in body ? { phone: readClearableText(body, "phone") ?? null } : {}),
      ...("notes" in body ? { notes: readClearableText(body, "notes") ?? null } : {}),
    };
  }

  @Put("suppliers/:id/items/:itemId")
  public async setSupplierItem(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Param("itemId") itemId: string,
    @Body() rawBody: unknown,
  ): Promise<SupplierResponse> {
    requireCapability(request, "managePurchasing");
    const body = bodyOf(rawBody);
    const packSize = stringField(body, "packSize");

    return {
      supplier: await this.purchasing.setSupplierItem(
        requireUuidParameter(id, "supplier"),
        requireUuidParameter(itemId, "item"),
        {
          ...(packSize === undefined ? {} : { packSize }),
          ...("unitPrice" in body
            ? { unitPrice: readClearableText(body, "unitPrice") ?? null }
            : {}),
          ...("supplierReference" in body
            ? { supplierReference: readClearableText(body, "supplierReference") ?? null }
            : {}),
        },
      ),
    };
  }

  @Delete("suppliers/:id/items/:itemId")
  public async removeSupplierItem(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Param("itemId") itemId: string,
  ): Promise<SupplierResponse> {
    requireCapability(request, "managePurchasing");

    return {
      supplier: await this.purchasing.removeSupplierItem(
        requireUuidParameter(id, "supplier"),
        requireUuidParameter(itemId, "item"),
      ),
    };
  }

  @Get("purchasing/suggestions")
  public suggestions(@Req() request: FastifyRequest): Promise<OrderSuggestionsResponse> {
    requireCapability(request, "managePurchasing");

    return this.purchasing.suggestions(currentUser(request).id);
  }

  @Get("purchase-orders")
  public async listOrders(
    @Req() request: FastifyRequest,
    @Query("status") rawStatus?: unknown,
    @Query("supplierId") rawSupplierId?: unknown,
  ): Promise<PurchaseOrderListResponse> {
    requireCapability(request, "managePurchasing");

    const status = singleQueryValue(rawStatus, "status");
    const supplierId = singleQueryValue(rawSupplierId, "supplierId");

    return {
      orders: await this.purchasing.listOrders({
        status: statusOf(status),
        supplierId:
          supplierId === undefined || supplierId.length === 0
            ? undefined
            : requireUuidParameter(supplierId, "supplier"),
      }),
    };
  }

  @Get("purchase-orders/:id")
  public async order(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<PurchaseOrderResponse> {
    requireCapability(request, "managePurchasing");

    return { order: await this.purchasing.orderDetail(requireUuidParameter(id, "order")) };
  }

  @Post("purchase-orders")
  public async createOrder(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<PurchaseOrderResponse> {
    requireCapability(request, "managePurchasing");

    return {
      order: await this.purchasing.createOrder(orderOf(bodyOf(rawBody)), currentUser(request).id),
    };
  }

  /** The "create 2 draft orders" button: one draft per supplier, all or none. */
  @Post("purchase-orders/batch")
  public async createOrders(
    @Req() request: FastifyRequest,
    @Body() rawBody: unknown,
  ): Promise<PurchaseOrderListResponse> {
    requireCapability(request, "managePurchasing");

    return {
      orders: await this.purchasing.createOrders(
        readBoundedArray(bodyOf(rawBody), "orders", MAX_BATCH).map((raw) => orderOf(bodyOf(raw))),
        currentUser(request).id,
      ),
    };
  }

  @Patch("purchase-orders/:id")
  public async updateOrder(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<PurchaseOrderResponse> {
    requireCapability(request, "managePurchasing");
    const body = bodyOf(rawBody);

    return {
      order: await this.purchasing.updateOrder(requireUuidParameter(id, "order"), {
        ...("expectedOn" in body
          ? { expectedOn: readClearableText(body, "expectedOn") ?? null }
          : {}),
        ...("note" in body ? { note: readClearableText(body, "note") ?? null } : {}),
        ...("lines" in body ? { lines: linesOf(body, "lines") } : {}),
      }),
    };
  }

  @Post("purchase-orders/:id/send")
  public async markSent(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<PurchaseOrderResponse> {
    requireCapability(request, "managePurchasing");

    return { order: await this.purchasing.markSent(requireUuidParameter(id, "order")) };
  }

  @Post("purchase-orders/:id/cancel")
  public async cancel(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
  ): Promise<PurchaseOrderResponse> {
    requireCapability(request, "managePurchasing");

    return { order: await this.purchasing.cancel(requireUuidParameter(id, "order")) };
  }

  @Post("purchase-orders/:id/receive")
  public async receive(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() rawBody: unknown,
  ): Promise<PurchaseOrderResponse> {
    requireCapability(request, "managePurchasing");
    requireCapability(request, "manageStock");
    const body = bodyOf(rawBody);

    return {
      order: await this.purchasing.receive(
        requireUuidParameter(id, "order"),
        {
          locationId: requireUuid(body, "locationId", "where the delivery goes"),
          lines: linesOf(body, "lines"),
        },
        { userId: currentUser(request).id },
      ),
    };
  }
}

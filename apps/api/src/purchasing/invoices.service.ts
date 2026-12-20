import { createHash, randomUUID } from "node:crypto";

import type {
  InvoiceDetailView,
  InvoiceLineInput,
  InvoiceLineView,
  InvoiceMediaType,
  InvoicePaymentStatus,
  InvoiceSummaryView,
  InvoiceUploadRequest,
  OrderInvoicesResponse,
  OrderMatchView,
  ReadInvoiceResponse,
  UpdateInvoicePaymentRequest,
  UpdateInvoiceRequest,
} from "@stockcontrol/contracts";
import {
  MAX_INVOICE_BYTES,
  MAX_INVOICE_LINES,
  MAX_INVOICES_PER_ORDER,
  packLabel,
  invoicePaymentStatuses,
  resourceUnavailable,
  serviceUnavailable,
} from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { StockControlDatabase } from "@stockcontrol/platform-database";
import { sql, type Kysely, type Transaction } from "kysely";

import type { AiGateway } from "../ai/ai-gateway";
import { notFound } from "../inventory/stock-writer";
import { duplicateOrRethrow } from "../inventory/catalogue-writer";
import { S3PrivateObjectStorage, type PrivateObjectStorage } from "../media/media-storage";
import { formatMoney, parseMoney } from "../stock/money";
import { parseQuantity, formatQuantity } from "../stock/quantity";
import { decodeInvoiceFile } from "./invoice-files";
import { matchOrder, type MatchInvoiceLine, type MatchOrderLine } from "./invoice-match";
import {
  INVOICE_RESPONSE_SCHEMA,
  INVOICE_SYSTEM_PROMPT,
  invoiceContextText,
  parseInvoiceAnswer,
  type OrderLineContext,
} from "./invoice-reading";
import { clean, dateOnly, refuse, requireMoney } from "./purchasing.service";

type Database = Kysely<StockControlDatabase> | Transaction<StockControlDatabase>;

const SCHEMA = "stockcontrol";
/** Reasoning tokens count against the cap, so it is generous: a long invoice is a long answer. */
const MAX_OUTPUT_TOKENS = 8_000;

interface OrderLineKey {
  readonly id: string;
  readonly key: string;
  readonly itemReference: string;
  readonly itemName: string;
  readonly unit: string;
  readonly packLabel: string | null;
  readonly packSize: string | null;
  readonly supplierReference: string | null;
}

export interface InvoiceActor {
  readonly id: string;
  readonly role: string;
}

export interface InvoiceFile {
  readonly bytes: Buffer;
  readonly mediaType: InvoiceMediaType;
  readonly fileName: string;
}

interface InvoiceRow {
  readonly id: string;
  readonly order_id: string;
  readonly order_reference: string;
  readonly supplier_id: string;
  readonly supplier_name: string;
  readonly invoice_number: string | null;
  readonly invoice_date: Date | string | null;
  readonly due_on: Date | string | null;
  readonly net_total: string | null;
  readonly vat_total: string | null;
  readonly gross_total: string | null;
  readonly payment_status: InvoicePaymentStatus;
  readonly paid_amount: string | null;
  readonly paid_on: Date | string | null;
  readonly note: string | null;
  readonly object_key: string | null;
  readonly original_file_name: string | null;
  readonly media_type: InvoiceMediaType | null;
  readonly uploaded_at: Date;
  readonly uploaded_by_name: string;
  readonly read_at: Date | null;
  readonly checked_at: Date | null;
  readonly checked_by_name: string | null;
  readonly overdue: boolean;
}

const dateField = (value: string | null | undefined, field: string): string | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null || value.trim().length === 0) return null;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(trimmed) || Number.isNaN(Date.parse(`${trimmed}T00:00:00Z`))) {
    throw refuse(field, "Choose a date.");
  }
  return trimmed;
};

const moneyField = (value: string | null | undefined, field: string): string | null | undefined =>
  value === undefined ? undefined : requireMoney(value, field);

const unavailableAnswer = (): ApplicationFailureException =>
  new ApplicationFailureException(
    serviceUnavailable({
      code: "ai.unusable_answer",
      detail:
        "The AI gave an answer that could not be used. That attempt may still have been charged. You can fill the invoice in by hand, or press Read this invoice to try once more.",
    }),
  );

/**
 * Supplier invoices against purchase orders: keep the file, read it once on
 * request, let the office check it, and lay it beside what was ordered and
 * received. It never pays anything, never books stock and never rewrites a
 * cost; the one place it touches a price is a supplier's usual price, and only
 * when somebody presses the button on that line.
 */
export class InvoicesService {
  private readonly maxBytes: number;

  public constructor(
    private readonly database: Kysely<StockControlDatabase>,
    private readonly gateway: AiGateway,
    private readonly storage: PrivateObjectStorage = new S3PrivateObjectStorage(),
    private readonly today: () => Date = () => new Date(),
  ) {
    const configured = Number(process.env.INVOICE_MAX_BYTES ?? String(MAX_INVOICE_BYTES));
    this.maxBytes = Number.isInteger(configured) && configured > 0 ? configured : MAX_INVOICE_BYTES;
  }

  // ------------------------------------------------------------------- reads

  public async list(filter: {
    readonly status?: InvoicePaymentStatus | undefined;
    readonly orderId?: string | undefined;
    readonly supplierId?: string | undefined;
    readonly search?: string | undefined;
    readonly overdueOnly?: boolean | undefined;
  }): Promise<readonly InvoiceSummaryView[]> {
    return (await this.rows(this.database, filter)).map((row) => this.summaryOf(row));
  }

  public async forOrder(orderId: string): Promise<OrderInvoicesResponse> {
    const order = await this.requireOrder(this.database, orderId);
    const invoices = await this.list({ orderId });
    return {
      invoices,
      match: await this.matchFor(this.database, order.id, order.reference, order.supplierId),
    };
  }

  public async detail(id: string): Promise<InvoiceDetailView> {
    return this.detailOf(this.database, id);
  }

  /** The stored file, checked against the digest recorded when it was uploaded. */
  public async file(id: string): Promise<InvoiceFile> {
    const row = await this.database
      .withSchema(SCHEMA)
      .selectFrom("supplier_invoices")
      .select(["object_key", "original_file_name", "media_type", "byte_length", "sha256"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (
      row === undefined ||
      row.object_key === null ||
      row.original_file_name === null ||
      row.media_type === null
    ) {
      throw notFound("A document for that invoice");
    }

    const stored = await this.storage.getObject(row.object_key);
    const digest = createHash("sha256").update(stored.bytes).digest("hex");
    if (stored.bytes.length !== Number(row.byte_length) || digest !== row.sha256) {
      throw new ApplicationFailureException(
        resourceUnavailable({
          detail:
            "The stored copy of that invoice failed its integrity check, so it was not shown.",
        }),
      );
    }
    return { bytes: stored.bytes, mediaType: row.media_type, fileName: row.original_file_name };
  }

  // ------------------------------------------------------------------ writes

  public async upload(
    orderId: string,
    actor: InvoiceActor,
    input: InvoiceUploadRequest,
  ): Promise<InvoiceDetailView> {
    const order = await this.requireRoomForInvoice(orderId);
    const bytes = decodeInvoiceFile(input, this.maxBytes);
    const id = randomUUID();
    const stored = await this.storeFile(`supplier-invoices/${id}`, bytes, input);

    try {
      await this.database
        .withSchema(SCHEMA)
        .insertInto("supplier_invoices")
        .values({
          id,
          order_id: orderId,
          supplier_id: order.supplierId,
          ...stored,
          uploaded_by_user_id: actor.id,
        })
        .execute();
    } catch {
      await this.storage.deleteObject(stored.object_key).catch(() => undefined);
      throw new ApplicationFailureException(
        resourceUnavailable({ detail: "That invoice could not be stored. Try again." }),
      );
    }
    return this.detailOf(this.database, id);
  }

  /**
   * An invoice with no document: the supplier phoned the figures, or the photo
   * would not upload. It is an ordinary invoice in every other way, so the same
   * checks, match report and payment tracking apply; only reading it with AI is
   * unavailable, because there is nothing to send.
   */
  public async createTyped(orderId: string, actor: InvoiceActor): Promise<InvoiceDetailView> {
    const order = await this.requireRoomForInvoice(orderId);
    const id = randomUUID();
    await this.database
      .withSchema(SCHEMA)
      .insertInto("supplier_invoices")
      .values({
        id,
        order_id: orderId,
        supplier_id: order.supplierId,
        object_key: null,
        original_file_name: null,
        media_type: null,
        byte_length: null,
        sha256: null,
        uploaded_by_user_id: actor.id,
      })
      .execute();
    return this.detailOf(this.database, id);
  }

  /** Adds the document to an invoice that was typed in first. An existing document is never replaced. */
  public async attachFile(id: string, input: InvoiceUploadRequest): Promise<InvoiceDetailView> {
    const row = await this.database
      .withSchema(SCHEMA)
      .selectFrom("supplier_invoices")
      .select(["object_key", "payment_status"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (row === undefined) throw notFound("That invoice");
    if (row.object_key !== null) {
      throw refuse("invoice", "That invoice already has its document.");
    }
    if (row.payment_status === "Void") {
      throw refuse("invoice", "A void invoice cannot have a document added.");
    }

    const bytes = decodeInvoiceFile(input, this.maxBytes);
    /* Its own key, so losing a race to attach never overwrites the winner's stored file. */
    const stored = await this.storeFile(`supplier-invoices/${id}-${randomUUID()}`, bytes, input);
    try {
      /* Only a row still without a document is filled, so two people attaching at once cannot overwrite each other. */
      const result = await this.database
        .withSchema(SCHEMA)
        .updateTable("supplier_invoices")
        .set({ ...stored, updated_at: new Date() })
        .where("id", "=", id)
        .where("object_key", "is", null)
        .executeTakeFirst();
      if (Number(result.numUpdatedRows) !== 1) {
        throw refuse("invoice", "That invoice already has its document.");
      }
    } catch (error: unknown) {
      await this.storage.deleteObject(stored.object_key).catch(() => undefined);
      throw error instanceof ApplicationFailureException
        ? error
        : new ApplicationFailureException(
            resourceUnavailable({ detail: "That document could not be stored. Try again." }),
          );
    }
    return this.detailOf(this.database, id);
  }

  private async requireRoomForInvoice(orderId: string): Promise<{ readonly supplierId: string }> {
    const order = await this.requireOrder(this.database, orderId);
    if (order.status === "Cancelled") {
      throw refuse("order", "That order was cancelled, so an invoice cannot be added to it.");
    }
    if (order.status === "Draft") {
      throw refuse("order", "Mark the order as sent before adding an invoice to it.");
    }

    const count = await this.database
      .withSchema(SCHEMA)
      .selectFrom("supplier_invoices")
      .select((builder) => builder.fn.countAll<string>().as("total"))
      .where("order_id", "=", orderId)
      .executeTakeFirst();
    if (Number(count?.total ?? 0) >= MAX_INVOICES_PER_ORDER) {
      throw refuse(
        "order",
        `An order can have at most ${String(MAX_INVOICES_PER_ORDER)} invoices.`,
      );
    }
    return order;
  }

  /** Writes the file, reads it back and checks it against its digest before anything points at it. */
  private async storeFile(
    objectKey: string,
    bytes: Buffer,
    input: InvoiceUploadRequest,
  ): Promise<{
    readonly object_key: string;
    readonly original_file_name: string;
    readonly media_type: InvoiceUploadRequest["mediaType"];
    readonly byte_length: number;
    readonly sha256: string;
  }> {
    const digest = createHash("sha256").update(bytes).digest("hex");

    await this.storage.putObject({ key: objectKey, bytes, mediaType: input.mediaType });
    try {
      const stored = await this.storage.getObject(objectKey);
      if (
        stored.bytes.length !== bytes.length ||
        createHash("sha256").update(stored.bytes).digest("hex") !== digest
      ) {
        throw new Error("The stored invoice failed its integrity check.");
      }
    } catch {
      await this.storage.deleteObject(objectKey).catch(() => undefined);
      throw new ApplicationFailureException(
        resourceUnavailable({ detail: "That invoice could not be stored. Try again." }),
      );
    }
    return {
      object_key: objectKey,
      original_file_name: input.originalFileName,
      media_type: input.mediaType,
      byte_length: bytes.length,
      sha256: digest,
    };
  }

  /**
   * The one paid press. Reading replaces whatever was on the form, because the
   * person asked for it; a figure that cannot be used is left blank and said
   * so in `notes`, never guessed.
   */
  public async read(id: string, actor: InvoiceActor): Promise<ReadInvoiceResponse> {
    const row = await this.database
      .withSchema(SCHEMA)
      .selectFrom("supplier_invoices")
      .select(["id", "order_id", "supplier_id", "payment_status", "checked_at", "media_type"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (row === undefined) throw notFound("That invoice");
    if (row.payment_status === "Void") throw refuse("invoice", "A void invoice cannot be read.");
    if (row.media_type === null) {
      throw refuse(
        "invoice",
        "This invoice has no document to read. Add the photo or PDF first, or type the figures in.",
      );
    }
    if (row.checked_at !== null) {
      throw refuse(
        "invoice",
        "Take the confirmation back before reading this invoice again, because reading replaces what is filled in.",
      );
    }

    const file = await this.file(id);
    const order = await this.requireOrder(this.database, row.order_id);
    const context = await this.orderContext(row.order_id);
    const base64 = file.bytes.toString("base64");
    const document =
      file.mediaType === "application/pdf"
        ? ({
            type: "file",
            file: { filename: "invoice.pdf", mediaType: "application/pdf", base64 },
          } as const)
        : ({
            type: "image_url",
            image_url: { url: `data:${file.mediaType};base64,${base64}`, detail: "high" },
          } as const);

    const { answer, cost } = await this.gateway.press(actor, "invoice_read", async (press) => {
      const response = await press.call({
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        responseSchema: INVOICE_RESPONSE_SCHEMA,
        messages: [
          { role: "system", content: INVOICE_SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              {
                type: "text",
                text: invoiceContextText(order.reference, order.supplierName, context),
              },
              document,
            ],
          },
        ],
      });
      return { answer: response.text, cost: press.cost() };
    });

    const read = parseInvoiceAnswer(answer);
    if (read === null) throw unavailableAnswer();

    const notes: string[] = [];
    const byReference = new Map(
      (await this.orderLines(row.order_id)).map((line) => [line.key.toLowerCase(), line.id]),
    );

    await this.database.transaction().execute(async (tx) => {
      let number = read.invoiceNumber;
      if (number !== null) {
        const clash = await tx
          .withSchema(SCHEMA)
          .selectFrom("supplier_invoices")
          .select("id")
          .where("supplier_id", "=", row.supplier_id)
          .where("id", "<>", id)
          .where("payment_status", "<>", "Void")
          .where(sql`lower(invoice_number)`, "=", number.toLowerCase())
          .executeTakeFirst();
        if (clash !== undefined) {
          notes.push(
            `The invoice number ${number} is already recorded for this supplier, so it was left blank. Open the other invoice, or void it, then type the number in.`,
          );
          number = null;
        }
      }
      if (read.lines.length === 0) {
        notes.push("No product lines could be read. Add them by hand if you need them.");
      }

      await tx
        .withSchema(SCHEMA)
        .updateTable("supplier_invoices")
        .set({
          invoice_number: number,
          invoice_date: read.invoiceDate,
          due_on: read.dueOn,
          net_total: read.netTotal,
          vat_total: read.vatTotal,
          gross_total: read.grossTotal,
          read_by_user_id: actor.id,
          read_at: sql<Date>`now()`,
          updated_at: sql<Date>`now()`,
        })
        .where("id", "=", id)
        .execute();
      await this.replaceLines(
        tx,
        id,
        read.lines.map((line) => ({
          description: line.description,
          supplierReference: line.supplierReference,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          lineTotal: line.lineTotal,
          orderLineId:
            line.itemReference === null
              ? null
              : (byReference.get(line.itemReference.toLowerCase()) ?? null),
        })),
      );
    });

    return { invoice: await this.detailOf(this.database, id), cost, notes };
  }

  public async update(
    id: string,
    actor: InvoiceActor,
    input: UpdateInvoiceRequest,
  ): Promise<InvoiceDetailView> {
    const number =
      input.invoiceNumber === undefined
        ? undefined
        : clean(input.invoiceNumber, "invoiceNumber", 80);
    const figures = {
      invoice_date: dateField(input.invoiceDate, "invoiceDate"),
      due_on: dateField(input.dueOn, "dueOn"),
      net_total: moneyField(input.netTotal, "netTotal"),
      vat_total: moneyField(input.vatTotal, "vatTotal"),
      gross_total: moneyField(input.grossTotal, "grossTotal"),
    };
    const note = input.note === undefined ? undefined : clean(input.note, "note", 1_000);
    const changesFigures =
      number !== undefined ||
      input.lines !== undefined ||
      Object.values(figures).some((value) => value !== undefined);

    try {
      await this.database.transaction().execute(async (tx) => {
        const row = await tx
          .withSchema(SCHEMA)
          .selectFrom("supplier_invoices")
          .select(["order_id", "invoice_number", "payment_status", "checked_at"])
          .where("id", "=", id)
          .forUpdate()
          .executeTakeFirst();
        if (row === undefined) throw notFound("That invoice");
        if (row.payment_status === "Void") {
          throw refuse("invoice", "A void invoice cannot be changed.");
        }
        const staysChecked = row.checked_at !== null && input.checked !== false;
        if (changesFigures && staysChecked) {
          throw refuse(
            "invoice",
            "This invoice has been confirmed. Take the confirmation back before changing its figures.",
          );
        }

        if (input.lines !== undefined) await this.replaceLines(tx, id, input.lines, row.order_id);

        const confirming = input.checked === true;
        const finalNumber = number === undefined ? row.invoice_number : number;
        if (confirming && finalNumber === null) {
          throw refuse("invoiceNumber", "Add the invoice number before confirming the invoice.");
        }

        await tx
          .withSchema(SCHEMA)
          .updateTable("supplier_invoices")
          .set({
            ...(number === undefined ? {} : { invoice_number: number }),
            ...Object.fromEntries(
              Object.entries(figures).filter(([, value]) => value !== undefined),
            ),
            ...(note === undefined ? {} : { note }),
            ...(input.checked === undefined
              ? {}
              : input.checked
                ? { checked_by_user_id: actor.id, checked_at: sql<Date>`now()` }
                : { checked_by_user_id: null, checked_at: null }),
            updated_at: sql<Date>`now()`,
          })
          .where("id", "=", id)
          .execute();
      });
    } catch (error: unknown) {
      throw duplicateOrRethrow(error, {
        supplier_invoices_number_key: {
          invoiceNumber: [
            "That supplier already has an invoice with this number. Open that one, or void it first.",
          ],
        },
      });
    }
    return this.detailOf(this.database, id);
  }

  public async setPayment(
    id: string,
    input: UpdateInvoicePaymentRequest,
  ): Promise<InvoiceDetailView> {
    if (!(invoicePaymentStatuses as readonly string[]).includes(input.paymentStatus)) {
      throw refuse("paymentStatus", "Choose a status from the list.");
    }
    const paid = moneyField(input.paidAmount, "paidAmount");
    const paidOn = dateField(input.paidOn, "paidOn");

    try {
      await this.database.transaction().execute(async (tx) => {
        const row = await tx
          .withSchema(SCHEMA)
          .selectFrom("supplier_invoices")
          .select(["gross_total", "net_total", "vat_total"])
          .where("id", "=", id)
          .forUpdate()
          .executeTakeFirst();
        if (row === undefined) throw notFound("That invoice");

        const total = row.gross_total ?? row.net_total;
        let amount: string | null | undefined = paid;
        if (input.paymentStatus === "Unpaid") amount = null;
        if (input.paymentStatus === "PartPaid") {
          if (paid === null || paid === undefined || (parseMoney(paid) ?? 0n) <= 0n) {
            throw refuse("paidAmount", "Enter how much has been paid so far.");
          }
        }
        if (input.paymentStatus === "Paid" && (paid === undefined || paid === null)) {
          amount = total;
        }

        await tx
          .withSchema(SCHEMA)
          .updateTable("supplier_invoices")
          .set({
            payment_status: input.paymentStatus,
            ...(amount === undefined ? {} : { paid_amount: amount }),
            ...(input.paymentStatus === "Unpaid"
              ? { paid_on: null }
              : paidOn === undefined
                ? {}
                : { paid_on: paidOn }),
            updated_at: sql<Date>`now()`,
          })
          .where("id", "=", id)
          .execute();
      });
    } catch (error: unknown) {
      throw duplicateOrRethrow(error, {
        supplier_invoices_number_key: {
          paymentStatus: [
            "Another invoice from this supplier now has this number, so this one cannot be brought back. Change its number first.",
          ],
        },
      });
    }
    return this.detailOf(this.database, id);
  }

  /**
   * Sets the supplier's list price for the pack on the matched order line to
   * what this invoice line charged. It does not touch the order, any received
   * cost or any ledger line, so what was already booked stays as it was.
   */
  public async usePrice(id: string, lineId: string): Promise<InvoiceDetailView> {
    await this.database.transaction().execute(async (tx) => {
      const line = await tx
        .withSchema(SCHEMA)
        .selectFrom("supplier_invoice_lines")
        .innerJoin("supplier_invoices", "supplier_invoices.id", "supplier_invoice_lines.invoice_id")
        .leftJoin(
          "purchase_order_lines",
          "purchase_order_lines.id",
          "supplier_invoice_lines.order_line_id",
        )
        .leftJoin("supplier_item_packs", "supplier_item_packs.id", "purchase_order_lines.pack_id")
        .select([
          "supplier_invoices.supplier_id as supplier_id",
          "supplier_invoices.payment_status as payment_status",
          "purchase_order_lines.id as order_line_id",
          "purchase_order_lines.pack_size as line_pack_size",
          "supplier_item_packs.id as pack_id",
          "supplier_item_packs.pack_size as pack_size",
          "supplier_invoice_lines.unit_price as unit_price",
          "supplier_invoice_lines.line_total as line_total",
          "supplier_invoice_lines.quantity as quantity",
        ])
        .where("supplier_invoice_lines.id", "=", lineId)
        .where("supplier_invoice_lines.invoice_id", "=", id)
        .executeTakeFirst();
      if (line === undefined) throw notFound("That invoice line");
      if (line.payment_status === "Void") throw refuse("invoice", "A void invoice cannot be used.");
      if (line.order_line_id === null) {
        throw refuse("line", "Match this line to a line on the order first.");
      }
      if (line.pack_id === null || line.pack_size === null) {
        throw refuse(
          "line",
          "That pack is no longer on the supplier's list. Add it on the supplier page first.",
        );
      }
      const price =
        line.unit_price ??
        (line.line_total !== null && line.quantity !== null
          ? this.derivedPrice(line.line_total, line.quantity)
          : null);
      if (price === null) throw refuse("line", "This line has no unit price to use.");

      /* An invoice for a pack line is priced per pack already; an older line is priced per unit. */
      const packPrice = line.line_pack_size !== null ? price : this.perPack(price, line.pack_size);
      if (packPrice === null) throw refuse("line", "This line has no unit price to use.");

      await tx
        .withSchema(SCHEMA)
        .updateTable("supplier_item_packs")
        .set({ pack_price: packPrice, updated_at: new Date() })
        .where("id", "=", line.pack_id)
        .where("supplier_id", "=", line.supplier_id)
        .execute();
    });
    return this.detailOf(this.database, id);
  }

  // ----------------------------------------------------------------- helpers

  /** A price per unit as a price for a whole pack, to the nearest ten-thousandth. */
  private perPack(each: string, packSize: string): string | null {
    const money = parseMoney(each);
    const size = parseQuantity(packSize);
    if (money === null || size === null) return null;
    return formatMoney((money * BigInt(size) + 500n) / 1_000n);
  }

  private derivedPrice(total: string, quantity: string): string | null {
    const money = parseMoney(total);
    const units = parseQuantity(quantity);
    if (money === null || units === null || units <= 0) return null;
    const rounded = (money * 1_000n + BigInt(units) / 2n) / BigInt(units);
    const whole = rounded / 10_000n;
    return `${String(whole)}.${String(rounded % 10_000n).padStart(4, "0")}`;
  }

  private async requireOrder(
    database: Database,
    orderId: string,
  ): Promise<{
    readonly id: string;
    readonly reference: string;
    readonly supplierId: string;
    readonly supplierName: string;
    readonly status: string;
  }> {
    const row = await database
      .withSchema(SCHEMA)
      .selectFrom("purchase_orders")
      .innerJoin("suppliers", "suppliers.id", "purchase_orders.supplier_id")
      .select([
        "purchase_orders.id as id",
        "purchase_orders.reference as reference",
        "purchase_orders.supplier_id as supplier_id",
        "purchase_orders.status as status",
        "suppliers.name as supplier_name",
      ])
      .where("purchase_orders.id", "=", orderId)
      .executeTakeFirst();
    if (row === undefined) throw notFound("That order");
    return {
      id: row.id,
      reference: row.reference,
      supplierId: row.supplier_id,
      supplierName: row.supplier_name,
      status: row.status,
    };
  }

  /**
   * The order's lines with the name the model is asked to answer with. A part
   * on the order once is named by its item reference; a part bought in two
   * packs needs the pack as well, or the answer could not say which line.
   */
  private async orderLines(orderId: string): Promise<readonly OrderLineKey[]> {
    const lines = await this.database
      .withSchema(SCHEMA)
      .selectFrom("purchase_order_lines as l")
      .innerJoin("items", "items.id", "l.item_id")
      .leftJoin("supplier_item_packs as pack", "pack.id", "l.pack_id")
      .select([
        "l.id as id",
        "items.reference as reference",
        "items.name as name",
        "items.unit as unit",
        "l.pack_name as pack_name",
        "l.pack_size as pack_size",
        "pack.supplier_reference as supplier_reference",
      ])
      .where("l.order_id", "=", orderId)
      .orderBy("items.reference")
      .orderBy(sql`coalesce(l.pack_size, 0)`)
      .execute();
    const perItem = new Map<string, number>();
    for (const line of lines) perItem.set(line.reference, (perItem.get(line.reference) ?? 0) + 1);

    return lines.map((line): OrderLineKey => {
      const label =
        line.pack_size === null
          ? null
          : packLabel({ name: line.pack_name, packSize: line.pack_size }, line.unit);
      return {
        id: line.id,
        key:
          (perItem.get(line.reference) ?? 0) > 1
            ? `${line.reference} (${label ?? "in units"})`
            : line.reference,
        itemReference: line.reference,
        itemName: line.name,
        unit: line.unit,
        packLabel: label,
        packSize: line.pack_size,
        supplierReference: line.supplier_reference,
      };
    });
  }

  private async orderContext(orderId: string): Promise<readonly OrderLineContext[]> {
    return (await this.orderLines(orderId)).map((line) => ({
      key: line.key,
      itemName: line.itemName,
      unit: line.unit,
      packLabel: line.packLabel,
      packSize: line.packSize,
      supplierReference: line.supplierReference,
    }));
  }

  private async replaceLines(
    tx: Transaction<StockControlDatabase>,
    invoiceId: string,
    inputs: readonly InvoiceLineInput[],
    orderId?: string,
  ): Promise<void> {
    if (inputs.length > MAX_INVOICE_LINES) {
      throw refuse("lines", `An invoice can have at most ${String(MAX_INVOICE_LINES)} lines.`);
    }
    const resolvedOrderId =
      orderId ??
      (
        await tx
          .withSchema(SCHEMA)
          .selectFrom("supplier_invoices")
          .select("order_id")
          .where("id", "=", invoiceId)
          .executeTakeFirstOrThrow()
      ).order_id;
    const valid = new Set(
      (
        await tx
          .withSchema(SCHEMA)
          .selectFrom("purchase_order_lines")
          .select("id")
          .where("order_id", "=", resolvedOrderId)
          .execute()
      ).map((line) => line.id),
    );

    const values = inputs.map((input, index) => {
      const description = clean(input.description, "lines", 300);
      if (description === null) throw refuse("lines", "Every line needs a description.");
      let quantity: string | null = null;
      if (input.quantity !== undefined && input.quantity !== null && input.quantity.trim() !== "") {
        const parsed = parseQuantity(input.quantity);
        if (parsed === null || parsed < 0) {
          throw refuse("lines", "Enter each quantity as a number, or leave it blank.");
        }
        quantity = formatQuantity(parsed);
      }
      const orderLineId = input.orderLineId ?? null;
      if (orderLineId !== null && !valid.has(orderLineId)) {
        throw refuse("lines", "A line can only be matched to a part on this invoice's order.");
      }
      return {
        id: randomUUID(),
        invoice_id: invoiceId,
        position: index + 1,
        description,
        supplier_reference: clean(input.supplierReference, "lines", 80),
        quantity,
        unit_price: requireMoney(input.unitPrice, "lines"),
        line_total: requireMoney(input.lineTotal, "lines"),
        order_line_id: orderLineId,
      };
    });

    await tx
      .withSchema(SCHEMA)
      .deleteFrom("supplier_invoice_lines")
      .where("invoice_id", "=", invoiceId)
      .execute();
    if (values.length > 0) {
      await tx.withSchema(SCHEMA).insertInto("supplier_invoice_lines").values(values).execute();
    }
  }

  private async rows(
    database: Database,
    filter: {
      readonly id?: string | undefined;
      readonly status?: InvoicePaymentStatus | undefined;
      readonly orderId?: string | undefined;
      readonly supplierId?: string | undefined;
      readonly search?: string | undefined;
      readonly overdueOnly?: boolean | undefined;
    },
  ): Promise<readonly InvoiceRow[]> {
    let query = database
      .withSchema(SCHEMA)
      .selectFrom("supplier_invoices")
      .innerJoin("purchase_orders", "purchase_orders.id", "supplier_invoices.order_id")
      .innerJoin("suppliers", "suppliers.id", "supplier_invoices.supplier_id")
      .innerJoin("users as uploader", "uploader.id", "supplier_invoices.uploaded_by_user_id")
      .leftJoin("users as checker", "checker.id", "supplier_invoices.checked_by_user_id")
      .select([
        "supplier_invoices.id as id",
        "supplier_invoices.order_id as order_id",
        "purchase_orders.reference as order_reference",
        "supplier_invoices.supplier_id as supplier_id",
        "suppliers.name as supplier_name",
        "supplier_invoices.invoice_number as invoice_number",
        "supplier_invoices.invoice_date as invoice_date",
        "supplier_invoices.due_on as due_on",
        "supplier_invoices.net_total as net_total",
        "supplier_invoices.vat_total as vat_total",
        "supplier_invoices.gross_total as gross_total",
        "supplier_invoices.payment_status as payment_status",
        "supplier_invoices.paid_amount as paid_amount",
        "supplier_invoices.paid_on as paid_on",
        "supplier_invoices.note as note",
        "supplier_invoices.object_key as object_key",
        "supplier_invoices.original_file_name as original_file_name",
        "supplier_invoices.media_type as media_type",
        "supplier_invoices.uploaded_at as uploaded_at",
        "uploader.display_name as uploaded_by_name",
        "supplier_invoices.read_at as read_at",
        "supplier_invoices.checked_at as checked_at",
        "checker.display_name as checked_by_name",
        sql<boolean>`(supplier_invoices.payment_status in ('Unpaid', 'PartPaid') and supplier_invoices.due_on is not null and supplier_invoices.due_on < current_date)`.as(
          "overdue",
        ),
      ]);

    if (filter.id !== undefined) query = query.where("supplier_invoices.id", "=", filter.id);
    if (filter.status !== undefined) {
      query = query.where("supplier_invoices.payment_status", "=", filter.status);
    }
    if (filter.orderId !== undefined) {
      query = query.where("supplier_invoices.order_id", "=", filter.orderId);
    }
    if (filter.supplierId !== undefined) {
      query = query.where("supplier_invoices.supplier_id", "=", filter.supplierId);
    }
    if (filter.overdueOnly === true) {
      query = query
        .where("supplier_invoices.payment_status", "in", ["Unpaid", "PartPaid"])
        .where("supplier_invoices.due_on", "<", sql<string>`current_date`);
    }
    const search = filter.search?.trim();
    if (search !== undefined && search.length > 0) {
      const pattern = `%${search.replaceAll(/[\\%_]/gu, "\\$&")}%`;
      query = query.where((eb) =>
        eb.or([
          eb("supplier_invoices.invoice_number", "ilike", pattern),
          eb("purchase_orders.reference", "ilike", pattern),
          eb("suppliers.name", "ilike", pattern),
        ]),
      );
    }

    return query
      .orderBy("supplier_invoices.uploaded_at", "desc")
      .orderBy("supplier_invoices.id")
      .limit(500)
      .execute();
  }

  private summaryOf(row: InvoiceRow): InvoiceSummaryView {
    return {
      id: row.id,
      purchaseOrderId: row.order_id,
      orderReference: row.order_reference,
      supplierId: row.supplier_id,
      supplierName: row.supplier_name,
      invoiceNumber: row.invoice_number,
      invoiceDate: dateOnly(row.invoice_date),
      dueOn: dateOnly(row.due_on),
      netTotal: row.net_total,
      vatTotal: row.vat_total,
      grossTotal: row.gross_total,
      paymentStatus: row.payment_status,
      paidAmount: row.paid_amount,
      paidOn: dateOnly(row.paid_on),
      overdue: row.overdue,
      hasBeenRead: row.read_at !== null,
      checked: row.checked_at !== null,
      uploadedAt: row.uploaded_at.toISOString(),
    };
  }

  private async matchFor(
    database: Database,
    orderId: string,
    orderReference: string,
    supplierId: string,
  ): Promise<OrderMatchView> {
    const orderLines = await database
      .withSchema(SCHEMA)
      .selectFrom("purchase_order_lines as l")
      .innerJoin("items", "items.id", "l.item_id")
      .leftJoin("supplier_item_packs as pack", "pack.id", "l.pack_id")
      .select([
        "l.id as id",
        "items.id as item_id",
        "items.reference as reference",
        "items.name as name",
        "items.unit as unit",
        "l.quantity_ordered as ordered",
        "l.quantity_received as received",
        "l.unit_price as unit_price",
        "l.pack_id as pack_id",
        "l.pack_name as pack_name",
        "l.pack_size as pack_size",
        "l.pack_price as pack_price",
        "pack.supplier_reference as pack_code",
      ])
      .where("l.order_id", "=", orderId)
      .orderBy("items.reference")
      .orderBy(sql`coalesce(l.pack_size, 0)`)
      .execute();

    const siblings =
      orderLines.length === 0
        ? []
        : await database
            .withSchema(SCHEMA)
            .selectFrom("supplier_item_packs")
            .select(["id", "item_id", "supplier_reference"])
            .where("supplier_id", "=", supplierId)
            .where("supplier_reference", "is not", null)
            .where(
              "item_id",
              "in",
              orderLines.map((line) => line.item_id),
            )
            .execute();

    const invoices = await database
      .withSchema(SCHEMA)
      .selectFrom("supplier_invoices")
      .select(["id", "invoice_number", "checked_at"])
      .where("order_id", "=", orderId)
      .where("payment_status", "<>", "Void")
      .orderBy("uploaded_at")
      .orderBy("id")
      .execute();
    const byInvoice = new Map(invoices.map((invoice) => [invoice.id, invoice]));

    const lines =
      invoices.length === 0
        ? []
        : await database
            .withSchema(SCHEMA)
            .selectFrom("supplier_invoice_lines")
            .select([
              "invoice_id",
              "position",
              "description",
              "supplier_reference",
              "quantity",
              "unit_price",
              "line_total",
              "order_line_id",
            ])
            .where(
              "invoice_id",
              "in",
              invoices.map((invoice) => invoice.id),
            )
            .execute();

    const order = new Map(invoices.map((invoice, index) => [invoice.id, index]));
    const invoiceLines: MatchInvoiceLine[] = [...lines]
      .sort(
        (left, right) =>
          (order.get(left.invoice_id) ?? 0) - (order.get(right.invoice_id) ?? 0) ||
          left.position - right.position,
      )
      .map((line) => {
        const invoice = byInvoice.get(line.invoice_id);
        return {
          invoiceId: line.invoice_id,
          invoiceNumber: invoice?.invoice_number ?? null,
          checked: invoice?.checked_at !== null && invoice?.checked_at !== undefined,
          description: line.description,
          supplierReference: line.supplier_reference,
          quantity: line.quantity,
          unitPrice: line.unit_price,
          lineTotal: line.line_total,
          orderLineId: line.order_line_id,
        };
      });

    return matchOrder({
      orderId,
      orderReference,
      orderLines: orderLines.map((line): MatchOrderLine => ({
        id: line.id,
        itemId: line.item_id,
        itemReference: line.reference,
        itemName: line.name,
        unit: line.unit,
        ordered: line.ordered,
        received: line.received,
        unitPrice: line.unit_price,
        packLabel:
          line.pack_size === null
            ? null
            : packLabel({ name: line.pack_name, packSize: line.pack_size }, line.unit),
        packSize: line.pack_size,
        packPrice: line.pack_price,
        packCode: line.pack_code,
        otherPackCodes: siblings
          .filter((pack) => pack.item_id === line.item_id && pack.id !== line.pack_id)
          .flatMap((pack) => (pack.supplier_reference === null ? [] : [pack.supplier_reference])),
      })),
      invoiceLines,
      invoiceCount: invoices.length,
    });
  }

  private async detailOf(database: Database, id: string): Promise<InvoiceDetailView> {
    const [row] = await this.rows(database, { id });
    if (row === undefined) throw notFound("That invoice");

    const lines = await database
      .withSchema(SCHEMA)
      .selectFrom("supplier_invoice_lines")
      .leftJoin(
        "purchase_order_lines",
        "purchase_order_lines.id",
        "supplier_invoice_lines.order_line_id",
      )
      .leftJoin("items", "items.id", "purchase_order_lines.item_id")
      .leftJoin("supplier_item_packs", "supplier_item_packs.id", "purchase_order_lines.pack_id")
      .select([
        "supplier_invoice_lines.id as id",
        "supplier_invoice_lines.position as position",
        "supplier_invoice_lines.description as description",
        "supplier_invoice_lines.supplier_reference as supplier_reference",
        "supplier_invoice_lines.quantity as quantity",
        "supplier_invoice_lines.unit_price as unit_price",
        "supplier_invoice_lines.line_total as line_total",
        "supplier_invoice_lines.order_line_id as order_line_id",
        "items.reference as item_reference",
        "items.name as item_name",
        "items.unit as item_unit",
        "purchase_order_lines.pack_name as pack_name",
        "purchase_order_lines.pack_size as pack_size",
        /* In the terms the invoice is written in: per pack on a pack line, per unit on an older one. */
        sql<string | null>`case
          when purchase_order_lines.pack_size is not null then supplier_item_packs.pack_price
          else round(supplier_item_packs.pack_price / supplier_item_packs.pack_size, 4)
        end::text`.as("usual_price"),
      ])
      .where("supplier_invoice_lines.invoice_id", "=", id)
      .orderBy("supplier_invoice_lines.position")
      .execute();

    let linesTotal: bigint | null = null;
    for (const line of lines) {
      const value = line.line_total === null ? null : parseMoney(line.line_total);
      if (value !== null) linesTotal = (linesTotal ?? 0n) + value;
    }

    return {
      ...this.summaryOf(row),
      note: row.note,
      fileName: row.original_file_name,
      mediaType: row.media_type,
      fileUrl: row.object_key === null ? null : `/api/v1/invoices/${id}/file`,
      uploadedByName: row.uploaded_by_name,
      readAt: row.read_at === null ? null : row.read_at.toISOString(),
      checkedAt: row.checked_at === null ? null : row.checked_at.toISOString(),
      checkedByName: row.checked_by_name,
      lines: lines.map((line): InvoiceLineView => ({
        id: line.id,
        position: line.position,
        description: line.description,
        supplierReference: line.supplier_reference,
        quantity: line.quantity,
        unitPrice: line.unit_price,
        lineTotal: line.line_total,
        orderLineId: line.order_line_id,
        itemReference: line.item_reference,
        itemName: line.item_name,
        usualPrice: line.usual_price,
        packLabel:
          line.pack_size === null || line.item_unit === null
            ? null
            : packLabel({ name: line.pack_name, packSize: line.pack_size }, line.item_unit),
      })),
      linesTotal: linesTotal === null ? null : formatMoney(linesTotal),
      match: await this.matchFor(database, row.order_id, row.order_reference, row.supplier_id),
    };
  }
}

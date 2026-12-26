import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { PaymentError } from "./payment.errors.js";
import {
  ensurePaymentIndexes,
  paymentRepository,
} from "./payment.repository.js";
import {
  paymentHistoryQuerySchema,
  paymentStatusSchema,
} from "./payment.validation.js";
import type {
  CreatePaymentRecordInput,
  PaymentDocument,
  PaymentHistoryQuery,
  PaymentHistoryResult,
  PaymentStatus,
} from "./payment.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DEFAULT_CURRENCY = "bdt";
const DEFAULT_PAYMENT_METHOD = "stripe";

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === 11000,
  );
}

function parseObjectId(value: string, fieldName: string): ObjectId {
  const normalized = value.trim();
  if (!OBJECT_ID_PATTERN.test(normalized)) {
    throw new PaymentError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(normalized);
}

function parseOptionalDate(
  value: Date | string | undefined,
  fieldName: string,
): Date | undefined {
  if (value === undefined) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new PaymentError(400, `Invalid ${fieldName}`);
  }
  return date;
}

function normalizeCurrency(value: string | undefined): string {
  const currency = (value ?? DEFAULT_CURRENCY).trim().toLowerCase();
  if (!/^[a-z]{3}$/.test(currency)) {
    throw new PaymentError(400, "Payment currency is invalid");
  }
  return currency;
}

function parsePaymentStatus(value: unknown): PaymentStatus {
  const parsed = paymentStatusSchema.safeParse(value ?? "pending");
  if (!parsed.success) {
    throw new PaymentError(400, "Invalid payment status");
  }
  return parsed.data;
}

export function generateTransactionId(prefix = "txn"): string {
  const normalizedPrefix = prefix.trim() || "txn";
  return `${normalizedPrefix}_${randomUUID()}`;
}

export async function createPaymentRecord(
  input: CreatePaymentRecordInput,
): Promise<PaymentDocument> {
  const orderId =
    typeof input.orderId === "string"
      ? parseObjectId(input.orderId, "order id")
      : input.orderId;

  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new PaymentError(400, "Payment amount is invalid");
  }

  const status = parsePaymentStatus(input.status);
  const now = input.createdAt ?? new Date();
  const refundAmount =
    input.refundAmount !== undefined
      ? Number(input.refundAmount)
      : status === "refunded"
        ? amount
        : 0;
  if (
    !Number.isFinite(refundAmount) ||
    refundAmount < 0 ||
    refundAmount > amount
  ) {
    throw new PaymentError(400, "Refund amount is invalid");
  }

  const transactionId =
    input.transactionId?.trim() ||
    generateTransactionId(status === "pending" ? "pending" : "txn");

  const payment: PaymentDocument = {
    orderId,
    buyerId: input.buyerId?.trim() || undefined,
    sellerId: input.sellerId?.trim() || undefined,
    listingId: input.listingId ?? null,
    stripeSessionId: input.stripeSessionId ?? null,
    stripePaymentIntentId: input.stripePaymentIntentId ?? null,
    checkoutUrl: input.checkoutUrl ?? null,
    transactionId,
    amount,
    currency: normalizeCurrency(input.currency),
    paymentMethod:
      input.paymentMethod?.trim() || DEFAULT_PAYMENT_METHOD,
    status,
    refundAmount,
    paidAt:
      input.paidAt !== undefined
        ? input.paidAt
        : status === "paid" || status === "refunded"
          ? now
          : null,
    refundedAt:
      input.refundedAt !== undefined
        ? input.refundedAt
        : status === "refunded"
          ? now
          : null,
    gatewayResponse: input.gatewayResponse ?? null,
    createdAt: now,
    updatedAt: input.updatedAt ?? now,
  };

  await ensurePaymentIndexes();

  if (status === "paid" || status === "refunded") {
    const existing =
      await paymentRepository.findLatestSuccessfulPaymentForOrder(orderId);
    if (existing) {
      throw new PaymentError(
        409,
        "A successful payment already exists for this order",
      );
    }
  }

  try {
    const result = await paymentRepository.createPayment(payment);
    return { ...payment, _id: result.insertedId };
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new PaymentError(
        409,
        "Payment transaction already exists or the order is already paid",
      );
    }
    throw error;
  }
}

export async function getPaymentById(
  paymentId: string,
): Promise<PaymentDocument> {
  const objectId = parseObjectId(paymentId, "payment id");
  const payment = await paymentRepository.findPaymentById(objectId);
  if (!payment) {
    throw new PaymentError(404, "Payment not found");
  }
  return payment;
}

export async function getPaymentByTransactionId(
  transactionId: string,
): Promise<PaymentDocument | null> {
  const normalized = transactionId.trim();
  if (!normalized) {
    throw new PaymentError(400, "transactionId is required");
  }
  return paymentRepository.findPaymentByTransactionId(normalized);
}

export async function listPaymentHistory(
  query: PaymentHistoryQuery = {},
): Promise<PaymentHistoryResult> {
  const parsed = paymentHistoryQuerySchema.safeParse(query);
  if (!parsed.success) {
    throw new PaymentError(
      400,
      parsed.error.issues[0]?.message || "Invalid payment history query",
    );
  }

  const data = parsed.data;
  const page = data.page ?? DEFAULT_PAGE;
  const limit = Math.min(data.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
  const dateFrom = parseOptionalDate(data.dateFrom, "dateFrom");
  const dateTo = parseOptionalDate(data.dateTo, "dateTo");
  if (dateFrom && dateTo && dateFrom.getTime() > dateTo.getTime()) {
    throw new PaymentError(400, "dateFrom must not be after dateTo");
  }
  const orderId = data.orderId
    ? parseObjectId(data.orderId, "order id")
    : undefined;

  const { items, total } = await paymentRepository.findPaymentHistory({
    orderId,
    buyerId: data.buyerId,
    sellerId: data.sellerId,
    status: data.status,
    dateFrom,
    dateTo,
    skip: (page - 1) * limit,
    limit,
    sort: data.sort ?? "newest",
  });

  return {
    items,
    total,
    page,
    limit,
    totalPages: total > 0 ? Math.ceil(total / limit) : 0,
  };
}

export async function getOrderPaymentHistory(
  orderId: string,
  limit = MAX_LIMIT,
): Promise<PaymentDocument[]> {
  const normalizedOrderId = parseObjectId(orderId, "order id");
  const normalizedLimit = Math.min(
    Math.max(Math.trunc(Number(limit) || MAX_LIMIT), 1),
    MAX_LIMIT,
  );
  return paymentRepository.findPaymentsByOrderId(
    normalizedOrderId,
    normalizedLimit,
  );
}

export async function getSuccessfulPaymentForOrder(
  orderId: string,
): Promise<PaymentDocument | null> {
  const normalizedOrderId = parseObjectId(orderId, "order id");
  return paymentRepository.findLatestSuccessfulPaymentForOrder(
    normalizedOrderId,
  );
}

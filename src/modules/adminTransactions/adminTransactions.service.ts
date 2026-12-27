import { ObjectId } from "mongodb";
import { adminTransactionsRepository } from "./adminTransactions.repository.js";
import type {
  AdminTransaction,
  AdminTransactionAggregateDocument,
  AdminTransactionDetail,
  AdminTransactionOrderDocument,
  AdminTransactionParty,
  AdminTransactionSeller,
  AdminTransactionSellerApplicationDocument,
  AdminTransactionsMeta,
  AdminTransactionsQuery,
  AdminTransactionSortKey,
  AdminTransactionStatus,
  AdminTransactionStats,
  AdminTransactionUserDocument,
} from "./adminTransactions.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const MAX_SEARCH_LENGTH = 120;

const SUPPORTED_PAYMENT_STATUSES = new Set<AdminTransactionStatus>([
  "unpaid",
  "pending",
  "paid",
  "failed",
  "refunded",
]);

const SORT_OPTIONS: Record<AdminTransactionSortKey, Record<string, 1 | -1>> = {
  newest: { _transactionDate: -1, _id: -1 },
  oldest: { _transactionDate: 1, _id: 1 },
};

export class AdminTransactionsError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminTransactionsError";
    this.status = status;
  }
}

function parseObjectId(value: string, fieldName: string): ObjectId {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new AdminTransactionsError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(value);
}

function readQueryValue(value: unknown): string {
  if (Array.isArray(value)) return readQueryValue(value[0]);
  if (typeof value === "string") return value;
  return "";
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeId(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value);
}

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toIsoString(value: Date | string | undefined | null): string {
  if (!value) return new Date(0).toISOString();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? new Date(0).toISOString()
    : date.toISOString();
}

function toNullableIsoString(
  value: Date | string | undefined | null,
): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function serializeParty(
  user: AdminTransactionUserDocument | null | undefined,
  fallbackId: unknown,
  fallbackName: string,
): AdminTransactionParty {
  const email = normalizeText(user?.email);
  const name = normalizeText(user?.name) || email || fallbackName;

  return {
    id: user ? normalizeId(user._id) : normalizeId(fallbackId),
    name,
    email,
  };
}

function serializeSeller(
  transaction: AdminTransactionAggregateDocument,
  order: AdminTransactionOrderDocument | null,
): AdminTransactionSeller {
  const application: AdminTransactionSellerApplicationDocument | null | undefined =
    transaction.application;
  const party = serializeParty(
    transaction.seller,
    order?.sellerId,
    "Unknown seller",
  );
  const businessName =
    normalizeText(application?.businessName) ||
    normalizeText(transaction.seller?.name) ||
    party.name;

  return {
    ...party,
    businessName,
  };
}

function getOrderStatus(order: AdminTransactionOrderDocument | null): string | null {
  if (!order) return null;
  const status =
    normalizeText(order.status) || normalizeText(order.orderStatus);
  return status ? status.toLowerCase() : "pending";
}

function getOrderPaymentStatus(
  order: AdminTransactionOrderDocument | null,
): string | null {
  if (!order) return null;
  const status = normalizeText(order.paymentStatus);
  return status ? status.toLowerCase() : "unpaid";
}

function serializeTransaction(
  transaction: AdminTransactionAggregateDocument,
): AdminTransaction {
  const order = transaction.order ?? null;
  const orderId =
    normalizeId(transaction.orderId) || normalizeId(order?._id) || null;
  const transactionDate =
    transaction.transactionDate ??
    transaction.createdAt ??
    transaction.updatedAt;

  return {
    _id: transaction._id.toHexString(),
    transactionId:
      normalizeText(transaction.transactionId) ||
      transaction._id.toHexString(),
    orderId,
    orderNumber: normalizeText(order?.orderNumber) || null,
    productTitle:
      normalizeText(order?.listingSnapshot?.title) || "Product unavailable",
    buyer: serializeParty(transaction.buyer, order?.buyerId, "Unknown buyer"),
    seller: serializeSeller(transaction, order),
    amount: toNumber(transaction.amount),
    paymentMethod:
      (normalizeText(transaction.paymentMethod) ||
        normalizeText(transaction.method) ||
        "unknown"
      ).toLowerCase(),
    paymentStatus:
      normalizeText(transaction.paymentStatus).toLowerCase() || "pending",
    transactionDate: toIsoString(transactionDate),
  };
}

function serializeTransactionDetail(
  transaction: AdminTransactionAggregateDocument,
): AdminTransactionDetail {
  const order = transaction.order ?? null;
  const base = serializeTransaction(transaction);

  return {
    ...base,
    updatedAt: toIsoString(
      transaction.updatedAt ??
        transaction.createdAt ??
        transaction.transactionDate,
    ),
    orderStatus: getOrderStatus(order),
    orderPaymentStatus: getOrderPaymentStatus(order),
    orderCreatedAt: toNullableIsoString(order?.createdAt),
    orderPaidAt: toNullableIsoString(order?.paidAt),
  };
}

function parsePagination(query: { page?: unknown; limit?: unknown }): {
  page: number;
  limit: number;
} {
  const parseValue = (
    raw: unknown,
    fallback: number,
    min: number,
    max: number,
    name: string,
  ) => {
    if (raw === undefined || raw === null || raw === "") return fallback;
    const parsed = Number(raw);
    if (
      !Number.isFinite(parsed) ||
      !Number.isInteger(parsed) ||
      parsed < min
    ) {
      throw new AdminTransactionsError(400, `Invalid ${name} parameter`);
    }
    return Math.min(max, parsed);
  };

  return {
    page: parseValue(
      query.page,
      DEFAULT_PAGE,
      1,
      Number.MAX_SAFE_INTEGER,
      "page",
    ),
    limit: parseValue(query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT, "limit"),
  };
}

function parseDateBoundary(
  value: string,
  fieldName: "dateFrom" | "dateTo",
): Date | undefined {
  if (!value) return undefined;
  if (!DATE_PATTERN.test(value)) {
    throw new AdminTransactionsError(
      400,
      `Invalid ${fieldName}. Use YYYY-MM-DD format.`,
    );
  }
  const start = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(start.getTime()) ||
    start.toISOString().slice(0, 10) !== value
  ) {
    throw new AdminTransactionsError(400, `Invalid ${fieldName} date`);
  }
  return fieldName === "dateFrom" ? start : new Date(start.getTime() + DAY_MS);
}

function parseTransactionsQuery(
  rawQuery: Record<string, unknown>,
): AdminTransactionsQuery {
  const { page, limit } = parsePagination({
    page: rawQuery.page,
    limit: rawQuery.limit,
  });

  const search = readQueryValue(rawQuery.q ?? rawQuery.search)
    .trim()
    .slice(0, MAX_SEARCH_LENGTH);
  const rawPaymentStatus = readQueryValue(rawQuery.paymentStatus ?? rawQuery.status)
    .trim()
    .toLowerCase();
  const rawDateFrom = readQueryValue(rawQuery.dateFrom).trim();
  const rawDateTo = readQueryValue(rawQuery.dateTo).trim();
  const rawSort = readQueryValue(rawQuery.sort).trim().toLowerCase() || "newest";

  if (
    rawPaymentStatus &&
    rawPaymentStatus !== "all" &&
    !SUPPORTED_PAYMENT_STATUSES.has(rawPaymentStatus as AdminTransactionStatus)
  ) {
    throw new AdminTransactionsError(400, "Invalid payment status filter");
  }

  if (!(rawSort in SORT_OPTIONS)) {
    throw new AdminTransactionsError(400, "Invalid transaction sort option");
  }

  const dateFrom = parseDateBoundary(rawDateFrom, "dateFrom");
  const dateTo = parseDateBoundary(rawDateTo, "dateTo");
  if (dateFrom && dateTo && dateFrom.getTime() >= dateTo.getTime()) {
    throw new AdminTransactionsError(
      400,
      "dateFrom must be on or before dateTo",
    );
  }

  return {
    ...(search ? { search } : {}),
    ...(rawPaymentStatus && rawPaymentStatus !== "all"
      ? { paymentStatus: rawPaymentStatus as AdminTransactionStatus }
      : {}),
    ...(dateFrom ? { dateFrom } : {}),
    ...(dateTo ? { dateTo } : {}),
    sort: SORT_OPTIONS[rawSort as AdminTransactionSortKey],
    page,
    limit,
  };
}

function buildMeta(
  page: number,
  limit: number,
  total: number,
  stats: AdminTransactionStats,
): AdminTransactionsMeta {
  const totalPages = total > 0 ? Math.ceil(total / limit) : 0;
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: total > 0 && page < totalPages,
    hasPreviousPage: total > 0 && page > 1,
    stats,
  };
}

export async function listAdminTransactions(
  rawQuery: Record<string, unknown> = {},
): Promise<{ items: AdminTransaction[]; meta: AdminTransactionsMeta }> {
  const query = parseTransactionsQuery(rawQuery);
  const result = await adminTransactionsRepository.findTransactions(query);

  const stats: AdminTransactionStats = {
    totalTransactions: result.stats.totalTransactions,
    paidTransactions: result.stats.paidTransactions,
    pendingTransactions: result.stats.pendingTransactions,
    refundedTransactions: result.stats.refundedTransactions,
    failedTransactions: result.stats.failedTransactions,
    collectedRevenue: result.stats.collectedRevenue,
  };

  return {
    items: result.items.map(serializeTransaction),
    meta: buildMeta(query.page, query.limit, result.total, stats),
  };
}

export async function getAdminTransaction(
  transactionId: string,
): Promise<AdminTransactionDetail> {
  const objectId = parseObjectId(transactionId, "transaction id");
  const transaction =
    await adminTransactionsRepository.findTransactionById(objectId);
  if (!transaction) {
    throw new AdminTransactionsError(404, "Transaction not found");
  }
  return serializeTransactionDetail(transaction);
}

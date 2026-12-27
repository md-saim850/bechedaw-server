import { ObjectId } from "mongodb";
import { sellerPaymentsRepository } from "./sellerPayments.repository.js";
import type {
  SellerPayment,
  SellerPaymentAggregateDocument,
  SellerPaymentsListResult,
  SellerPaymentsMeta,
  SellerPaymentsQuery,
  SellerPaymentSortKey,
  SellerPaymentStatus,
} from "./sellerPayments.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const MAX_SEARCH_LENGTH = 120;

const SUPPORTED_PAYMENT_STATUSES = new Set<SellerPaymentStatus>([
  "unpaid",
  "pending",
  "paid",
  "failed",
  "refunded",
]);

const SORT_OPTIONS: Record<SellerPaymentSortKey, Record<string, 1 | -1>> = {
  newest: { _paymentDate: -1, _id: -1 },
  oldest: { _paymentDate: 1, _id: 1 },
};

export class SellerPaymentsError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SellerPaymentsError";
    this.status = status;
  }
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

function toNullableIsoString(
  value: Date | string | undefined | null,
): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toIsoString(value: Date | string | undefined | null): string {
  return toNullableIsoString(value) ?? new Date(0).toISOString();
}

function getSellerId(userId: string): string {
  if (!OBJECT_ID_PATTERN.test(userId)) {
    throw new SellerPaymentsError(400, "Invalid seller id");
  }
  return new ObjectId(userId).toHexString();
}

function parsePositiveInteger(
  raw: unknown,
  fallback: number,
  max: number,
  name: string,
): number {
  const value = readQueryValue(raw).trim();
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new SellerPaymentsError(400, `Invalid ${name} parameter`);
  }
  return Math.min(max, parsed);
}

function parseDateBoundary(
  value: string,
  fieldName: "dateFrom" | "dateTo",
): Date | undefined {
  if (!value) return undefined;
  if (!DATE_PATTERN.test(value)) {
    throw new SellerPaymentsError(
      400,
      `Invalid ${fieldName}. Use YYYY-MM-DD format.`,
    );
  }
  const start = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(start.getTime()) ||
    start.toISOString().slice(0, 10) !== value
  ) {
    throw new SellerPaymentsError(400, `Invalid ${fieldName} date`);
  }
  return fieldName === "dateFrom" ? start : new Date(start.getTime() + DAY_MS);
}

function parsePaymentsQuery(
  rawQuery: Record<string, unknown>,
): SellerPaymentsQuery {
  const page = parsePositiveInteger(
    rawQuery.page,
    DEFAULT_PAGE,
    1_000_000,
    "page",
  );
  const limit = parsePositiveInteger(
    rawQuery.limit,
    DEFAULT_LIMIT,
    MAX_LIMIT,
    "limit",
  );

  const search = readQueryValue(rawQuery.q ?? rawQuery.search)
    .trim()
    .slice(0, MAX_SEARCH_LENGTH);
  const rawPaymentStatus = readQueryValue(
    rawQuery.paymentStatus ?? rawQuery.status,
  )
    .trim()
    .toLowerCase();
  const rawDateFrom = readQueryValue(rawQuery.dateFrom).trim();
  const rawDateTo = readQueryValue(rawQuery.dateTo).trim();
  const rawSort =
    readQueryValue(rawQuery.sort).trim().toLowerCase() || "newest";

  if (
    rawPaymentStatus &&
    rawPaymentStatus !== "all" &&
    !SUPPORTED_PAYMENT_STATUSES.has(
      rawPaymentStatus as SellerPaymentStatus,
    )
  ) {
    throw new SellerPaymentsError(400, "Invalid payment status filter");
  }

  if (!(rawSort in SORT_OPTIONS)) {
    throw new SellerPaymentsError(400, "Invalid payment sort option");
  }

  const dateFrom = parseDateBoundary(rawDateFrom, "dateFrom");
  const dateTo = parseDateBoundary(rawDateTo, "dateTo");
  if (dateFrom && dateTo && dateFrom.getTime() >= dateTo.getTime()) {
    throw new SellerPaymentsError(
      400,
      "dateFrom must be on or before dateTo",
    );
  }

  return {
    ...(search ? { search } : {}),
    ...(rawPaymentStatus && rawPaymentStatus !== "all"
      ? { paymentStatus: rawPaymentStatus as SellerPaymentStatus }
      : {}),
    ...(dateFrom ? { dateFrom } : {}),
    ...(dateTo ? { dateTo } : {}),
    sort: SORT_OPTIONS[rawSort as SellerPaymentSortKey],
    page,
    limit,
  };
}

function getProductTitle(payment: SellerPaymentAggregateDocument): string {
  return (
    normalizeText(payment.order?.listingSnapshot?.title) ||
    normalizeText(payment.listing?.title) ||
    "Product unavailable"
  );
}

function getProductImage(payment: SellerPaymentAggregateDocument): string | null {
  const snapshotImage = payment.order?.listingSnapshot?.image;
  if (typeof snapshotImage === "string" && snapshotImage.trim()) {
    return snapshotImage.trim();
  }
  const listingImage = payment.listing?.images?.find(
    (image): image is string =>
      typeof image === "string" && image.trim().length > 0,
  );
  return listingImage?.trim() ?? null;
}

function serializePayment(
  payment: SellerPaymentAggregateDocument,
): SellerPayment {
  const order = payment.order ?? null;
  const buyer = payment.buyer ?? null;
  const id = payment._id.toHexString();
  const buyerId = normalizeId(buyer?._id) || normalizeId(order?.buyerId);
  const buyerName =
    normalizeText(buyer?.name) ||
    normalizeText(buyer?.email) ||
    "Unknown buyer";
  const paymentStatus =
    normalizeText(payment.paymentStatus).toLowerCase() || "pending";
  const orderId =
    normalizeId(payment.orderId) || normalizeId(order?._id) || null;

  return {
    id,
    transactionId: normalizeText(payment.transactionId) || id,
    orderId,
    orderNumber: normalizeText(order?.orderNumber) || null,
    productTitle: getProductTitle(payment),
    productImage: getProductImage(payment),
    buyer: {
      id: buyerId,
      name: buyerName,
      email: normalizeText(buyer?.email),
    },
    amount: toNumber(payment.amount),
    currency: normalizeText(payment.currency).toLowerCase() || "bdt",
    paymentMethod: (
      normalizeText(payment.paymentMethod) ||
      normalizeText(payment.method) ||
      "unknown"
    ).toLowerCase(),
    paymentStatus,
    paymentDate:
      toNullableIsoString(payment.paymentDate) ??
      toNullableIsoString(order?.paidAt) ??
      toNullableIsoString(payment.createdAt),
    createdAt: toNullableIsoString(payment.createdAt),
  };
}

function buildMeta(
  page: number,
  limit: number,
  total: number,
): SellerPaymentsMeta {
  const totalPages = total > 0 ? Math.ceil(total / limit) : 0;
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: total > 0 && page < totalPages,
    hasPreviousPage: total > 0 && page > 1,
  };
}

export async function getSellerPayments(
  userId: string,
  rawQuery: Record<string, unknown> = {},
): Promise<SellerPaymentsListResult> {
  const sellerId = getSellerId(userId);
  const query = parsePaymentsQuery(rawQuery);
  const result = await sellerPaymentsRepository.findSellerPayments(
    sellerId,
    query,
  );

  return {
    items: result.items.map(serializePayment),
    meta: buildMeta(query.page, query.limit, result.total),
  };
}

export { toIsoString };

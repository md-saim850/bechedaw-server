import { ObjectId } from "mongodb";
import { PaymentError } from "../payments/payment.errors.js";
import { createStripeRefundForOrder, getOrderRefundHistory } from "../payments/payment.refund.service.js";
import { adminOrdersRepository } from "./adminOrders.repository.js";
import { refundAdminOrderSchema } from "./adminOrders.validation.js";
import type {
  AdminOrder,
  AdminOrderAggregateDocument,
  AdminOrderDetail,
  AdminOrderListingDocument,
  AdminOrderPaymentDocument,
  AdminOrdersMeta,
  AdminOrdersQuery,
  AdminOrderRefundInfo,
  AdminOrderSeller,
  AdminOrderSortKey,
  AdminOrderStatus,
  AdminOrderTimelineItem,
  AdminOrderUser,
  AdminOrderUserDocument,
  AdminPaymentStatus,
  AdminRefundStatus,
} from "./adminOrders.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const MAX_SEARCH_LENGTH = 120;

const SUPPORTED_PAYMENT_STATUSES = new Set<AdminPaymentStatus>([
  "unpaid",
  "pending",
  "paid",
  "failed",
  "refunded",
]);

const SUPPORTED_ORDER_STATUSES = new Set<AdminOrderStatus>([
  "pending",
  "confirmed",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
]);

const SORT_OPTIONS: Record<AdminOrderSortKey, Record<string, 1 | -1>> = {
  newest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
};

export class AdminOrdersError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminOrdersError";
    this.status = status;
  }
}

function parseObjectId(value: string, fieldName: string): ObjectId {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new AdminOrdersError(400, `Invalid ${fieldName}`);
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

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getOrderStatus(order: AdminOrderAggregateDocument): string {
  if (typeof order.status === "string" && order.status.trim()) {
    return order.status.trim().toLowerCase();
  }
  if (typeof order.orderStatus === "string" && order.orderStatus.trim()) {
    return order.orderStatus.trim().toLowerCase();
  }
  return "pending";
}

function getPaymentStatus(order: AdminOrderAggregateDocument): string {
  if (typeof order.paymentStatus === "string" && order.paymentStatus.trim()) {
    return order.paymentStatus.trim().toLowerCase();
  }
  return "unpaid";
}

function getListingImages(
  listing: AdminOrderListingDocument | null | undefined,
): string[] {
  if (!listing || !Array.isArray(listing.images)) return [];
  return listing.images.filter(
    (image): image is string =>
      typeof image === "string" && image.trim().length > 0,
  );
}

function getSnapshotImage(
  order: AdminOrderAggregateDocument,
  listing: AdminOrderListingDocument | null | undefined,
): string | null {
  const snapshotImage = order.listingSnapshot?.image;
  if (typeof snapshotImage === "string" && snapshotImage.trim()) {
    return snapshotImage.trim();
  }
  return getListingImages(listing)[0] ?? null;
}

function getProductTitle(
  order: AdminOrderAggregateDocument,
  listing: AdminOrderListingDocument | null | undefined,
): string {
  return (
    order.listingSnapshot?.title?.trim() ||
    listing?.title?.trim() ||
    "Listing unavailable"
  );
}

function getAmount(
  order: AdminOrderAggregateDocument,
  listing: AdminOrderListingDocument | null | undefined,
  payment: AdminOrderPaymentDocument | null | undefined,
): number {
  if (order.amount !== undefined && order.amount !== null) {
    return toNumber(order.amount);
  }
  if (order.listingSnapshot?.price !== undefined) {
    return toNumber(order.listingSnapshot.price);
  }
  if (payment?.amount !== undefined && payment.amount !== null) {
    return toNumber(payment.amount);
  }
  return toNumber(listing?.price);
}

function getUserImage(
  user: AdminOrderUserDocument | null | undefined,
): string | null {
  const image =
    typeof user?.image === "string" && user.image.trim()
      ? user.image.trim()
      : typeof user?.profileImage === "string" && user.profileImage.trim()
        ? user.profileImage.trim()
        : "";
  return image || null;
}

function getUserAddress(user: AdminOrderUserDocument | null | undefined): string {
  if (!user) return "";
  const address = user.address;
  if (typeof address === "string") return address.trim();
  if (address && typeof address === "object" && !Array.isArray(address)) {
    if (typeof address.fullAddress === "string" && address.fullAddress.trim()) {
      return address.fullAddress.trim();
    }
    return [address.area, address.district, address.division]
      .map((part) => (typeof part === "string" ? part.trim() : ""))
      .filter(Boolean)
      .join(", ");
  }
  return "";
}

function serializeUser(
  user: AdminOrderUserDocument | null | undefined,
  fallbackId: unknown,
  fallbackName: string,
): AdminOrderUser {
  return {
    id: user ? normalizeId(user._id) : normalizeId(fallbackId),
    name: user?.name?.trim() || user?.email?.trim() || fallbackName,
    email: user?.email?.trim() || "",
    phone: user?.phone?.trim() || "",
    image: getUserImage(user),
    address: getUserAddress(user),
  };
}

function serializeSeller(
  order: AdminOrderAggregateDocument,
): AdminOrderSeller {
  const seller = serializeUser(order.seller, order.sellerId, "Unknown seller");
  return {
    ...seller,
    businessName:
      order.application?.businessName?.trim() || seller.name || "Unknown seller",
  };
}

function buildRefundInfo(
  order: AdminOrderAggregateDocument,
  payment: AdminOrderPaymentDocument | null | undefined,
  amount: number,
): AdminOrderRefundInfo {
  const paymentStatus = getPaymentStatus(order);
  const rawStatus = normalizeText(order.refundStatus).toLowerCase();
  const paymentRawStatus = normalizeText(payment?.refundStatus).toLowerCase();
  const paymentDocStatus = normalizeText(payment?.status).toLowerCase();
  const requestedFlag = Boolean(order.refundRequested);
  const processed =
    paymentStatus === "refunded" ||
    paymentDocStatus === "refunded" ||
    ["processed", "completed", "succeeded", "refunded"].includes(rawStatus) ||
    ["processed", "completed", "succeeded", "refunded"].includes(
      paymentRawStatus,
    );
  const explicitFailureOrProgress = [
    rawStatus,
    paymentRawStatus,
  ].some((status) =>
    [
      "processing",
      "pending",
      "requested",
      "failed",
      "canceled",
      "cancelled",
      "rejected",
      "denied",
    ].includes(status),
  );
  const effectiveRefundedAmount =
    order.refundAmount ?? payment?.refundAmount ?? 0;
  const partial =
    !processed &&
    (rawStatus === "partial" ||
      paymentRawStatus === "partial" ||
      (!explicitFailureOrProgress &&
        paymentStatus === "paid" &&
        effectiveRefundedAmount > 0 &&
        effectiveRefundedAmount < amount));
  const processing =
    !processed &&
    !partial &&
    (["processing", "pending"].includes(rawStatus) ||
      ["processing", "pending", "requires_action"].includes(paymentRawStatus));
  const requested =
    !processed &&
    !partial &&
    !processing &&
    (requestedFlag ||
      rawStatus === "requested" ||
      paymentRawStatus === "requested");
  const failed =
    !processed &&
    !partial &&
    !processing &&
    !requested &&
    (["failed", "canceled", "cancelled"].includes(rawStatus) ||
      ["failed", "canceled", "cancelled"].includes(paymentRawStatus));
  const rejected =
    !processed &&
    !partial &&
    !processing &&
    !requested &&
    !failed &&
    (["rejected", "denied"].includes(rawStatus) ||
      ["rejected", "denied"].includes(paymentRawStatus));

  let status: AdminRefundStatus = "none";
  if (processed) status = "processed";
  else if (partial) status = "partial";
  else if (processing) status = "processing";
  else if (requested) status = "requested";
  else if (failed) status = "failed";
  else if (rejected) status = "rejected";

  const rawAmount =
    order.refundAmount !== undefined && order.refundAmount !== null
      ? order.refundAmount
      : payment?.refundAmount;
  const refundAmount =
    rawAmount !== undefined &&
    rawAmount !== null &&
    Number.isFinite(Number(rawAmount))
      ? toNumber(rawAmount)
      : null;
  const refundedAmount =
    refundAmount !== null
      ? refundAmount
      : processed
        ? amount
        : 0;
  const remainingAmount = Math.max(
    0,
    Math.round((amount - refundedAmount) * 100) / 100,
  );

  const reason =
    normalizeText(order.refundReason) ||
    normalizeText(payment?.refundReason) ||
    null;
  const stripeRefundId =
    normalizeText(order.stripeRefundId) ||
    normalizeText(payment?.stripeRefundId) ||
    null;
  const failureReason =
    normalizeText(order.refundFailureReason) ||
    normalizeText(payment?.refundFailureReason) ||
    null;
  const refundedAt =
    status === "processed" || status === "partial"
      ? (toNullableIsoString(order.refundedAt) ??
        toNullableIsoString(payment?.refundedAt) ??
        toNullableIsoString(payment?.updatedAt) ??
        toNullableIsoString(order.updatedAt))
      : null;
  const requestedAt =
    toNullableIsoString(order.refundRequestedAt) ??
    toNullableIsoString(payment?.refundRequestedAt) ??
    (processing || requested || failed
      ? toNullableIsoString(order.updatedAt)
      : null);

  let eligible = false;
  let ineligibleReason: string | null = null;
  if (processed) {
    ineligibleReason = "This order has already been refunded.";
  } else if (paymentStatus !== "paid") {
    ineligibleReason = `Only paid orders can be refunded. Current payment status is ${paymentStatus}.`;
  } else if (status === "processing") {
    ineligibleReason =
      "A refund is already being processed by Stripe for this order.";
  } else if (remainingAmount <= 0) {
    ineligibleReason = "This order has no refundable amount.";
  } else {
    eligible = true;
  }

  return {
    status,
    requested: status === "requested",
    requestedAt,
    reason,
    amount:
      status === "processed" ||
      status === "partial" ||
      status === "processing" ||
      status === "requested" ||
      status === "failed"
        ? (refundAmount ?? amount)
        : null,
    remainingAmount,
    refundedAt,
    refundedBy:
      normalizeText(order.refundedBy) ||
      normalizeText(payment?.refundedBy) ||
      null,
    stripeRefundId,
    failureReason,
    eligible,
    ineligibleReason,
  };
}

function serializeOrder(order: AdminOrderAggregateDocument): AdminOrder {
  const listing = order.listing ?? null;
  const payment = order.payment ?? null;
  const amount = getAmount(order, listing, payment);
  const productTitle = getProductTitle(order, listing);
  const productImage = getSnapshotImage(order, listing);
  const buyer = serializeUser(order.buyer, order.buyerId, "Unknown buyer");
  const seller = serializeSeller(order);

  return {
    _id: order._id.toHexString(),
    orderNumber:
      typeof order.orderNumber === "string" && order.orderNumber.trim()
        ? order.orderNumber.trim()
        : null,
    listingId: normalizeId(order.listingId) || null,
    productTitle,
    productImage,
    buyerId: buyer.id || normalizeId(order.buyerId),
    sellerId: seller.id || normalizeId(order.sellerId),
    buyer,
    seller,
    amount,
    quantity: Math.max(1, Math.trunc(toNumber(order.quantity) || 1)),
    paymentStatus: getPaymentStatus(order),
    orderStatus: getOrderStatus(order),
    createdAt: toIsoString(order.createdAt),
    paidAt: toNullableIsoString(order.paidAt),
    refund: buildRefundInfo(order, payment, amount),
  };
}

function buildTimeline(
  order: AdminOrderAggregateDocument,
  orderStatus: string,
  paymentStatus: string,
  refund: AdminOrderRefundInfo,
): AdminOrderTimelineItem[] {
  const createdAt = toNullableIsoString(order.createdAt);
  const updatedAt = toNullableIsoString(order.updatedAt);
  const paidAt = toNullableIsoString(order.paidAt);
  const shippedAt = toNullableIsoString(order.shippedAt);
  const deliveredAt = toNullableIsoString(order.deliveredAt);

  const timeline: AdminOrderTimelineItem[] = [];

  if (orderStatus === "cancelled") {
    timeline.push(
      {
        status: "pending",
        label: "Order placed",
        description: "The buyer placed this order and checkout was started.",
        date: createdAt,
        completed: true,
      },
      {
        status: "confirmed",
        label: "Payment confirmed",
        description:
          paymentStatus === "paid"
            ? "Payment was confirmed through Stripe."
            : "Payment was not confirmed for this order.",
        date: paidAt,
        completed: Boolean(paidAt) || paymentStatus === "paid",
      },
      {
        status: "cancelled",
        label: "Order cancelled",
        description: "This order was cancelled and will not be fulfilled.",
        date:
          toNullableIsoString(order.cancelledAt) ?? updatedAt ?? createdAt,
        completed: true,
      },
    );
  } else {
    const rankByStatus: Record<string, number> = {
      pending: 0,
      confirmed: 1,
      processing: 2,
      shipped: 3,
      delivered: 4,
    };
    const currentRank = rankByStatus[orderStatus] ?? 0;

    const steps: Array<{
      status: string;
      label: string;
      description: string;
      rank: number;
      date: string | null;
    }> = [
      {
        status: "pending",
        label: "Order placed",
        description:
          paymentStatus === "paid"
            ? "The buyer placed this order."
            : "Order placed and awaiting payment confirmation.",
        rank: 0,
        date: createdAt,
      },
      {
        status: "confirmed",
        label: "Payment confirmed",
        description:
          "Payment was confirmed through Stripe and the order was accepted.",
        rank: 1,
        date: paidAt ?? (currentRank === 1 ? updatedAt : null),
      },
    ];

    if (orderStatus === "processing") {
      steps.push({
        status: "processing",
        label: "Processing",
        description: "The seller is preparing the order for shipment.",
        rank: 2,
        date: updatedAt,
      });
    }

    steps.push(
      {
        status: "shipped",
        label: "Shipped",
        description: "The seller marked this order as shipped.",
        rank: 3,
        date: shippedAt ?? (currentRank === 3 ? updatedAt : null),
      },
      {
        status: "delivered",
        label: "Delivered",
        description: "The order was delivered to the buyer.",
        rank: 4,
        date: deliveredAt ?? (currentRank === 4 ? updatedAt : null),
      },
    );

    timeline.push(
      ...steps.map((step) => ({
        status: step.status,
        label: step.label,
        description: step.description,
        date: step.date,
        completed: currentRank >= step.rank,
      })),
    );
  }

  if (refund.status === "requested") {
    timeline.push({
      status: "refunded",
      label: "Refund requested",
      description: refund.reason
        ? `Refund requested: ${refund.reason}`
        : "A refund was requested for this order.",
      date: refund.requestedAt,
      completed: true,
    });
  }

  if (refund.status === "processing") {
    timeline.push({
      status: "refunded",
      label: "Refund processing",
      description:
        "The refund was submitted to Stripe and is awaiting confirmation.",
      date: refund.requestedAt,
      completed: true,
    });
  }

  if (refund.status === "processed" || refund.status === "partial") {
    timeline.push({
      status: "refunded",
      label:
        refund.status === "partial"
          ? "Partial refund processed"
          : "Refund processed",
      description: refund.reason
        ? `${refund.status === "partial" ? "Partial refund" : "Refund"} processed: ${refund.reason}`
        : refund.status === "partial"
          ? "A partial refund was processed for this order."
          : "A refund was processed for this order.",
      date: refund.refundedAt,
      completed: true,
    });
  }

  if (refund.status === "failed" || refund.status === "rejected") {
    timeline.push({
      status: "refunded",
      label:
        refund.status === "failed" ? "Refund failed" : "Refund rejected",
      description:
        refund.failureReason ||
        (refund.reason
          ? `Refund attempt: ${refund.reason}`
          : "A refund attempt did not complete."),
      date: refund.requestedAt,
      completed: false,
    });
  }

  return timeline;
}

function serializeOrderDetail(
  order: AdminOrderAggregateDocument,
): AdminOrderDetail {
  const listing = order.listing ?? null;
  const payment = order.payment ?? null;
  const base = serializeOrder(order);
  const snapshot = order.listingSnapshot;
  const snapshotPrice =
    typeof snapshot?.price === "number" && Number.isFinite(snapshot.price)
      ? snapshot.price
      : toNumber(listing?.price);
  const paymentAmount =
    order.amount !== undefined && order.amount !== null
      ? toNumber(order.amount)
      : toNumber(payment?.amount ?? snapshotPrice);

  return {
    ...base,
    updatedAt: toIsoString(order.updatedAt ?? order.createdAt),
    shippedAt: toNullableIsoString(order.shippedAt),
    deliveredAt: toNullableIsoString(order.deliveredAt),
    cancelledAt: toNullableIsoString(order.cancelledAt),
    product: {
      listingId: normalizeId(order.listingId) || null,
      title: base.productTitle,
      image: base.productImage,
      price: snapshotPrice || base.amount,
      condition:
        snapshot?.condition?.trim() ||
        listing?.condition?.trim() ||
        "",
      categoryId:
        snapshot?.categoryId?.trim() ||
        listing?.categoryId?.trim() ||
        "",
      location:
        snapshot?.location?.trim() ||
        listing?.location?.trim() ||
        "",
      quantity: base.quantity,
    },
    shippingAddress:
      typeof order.shippingAddress === "string" && order.shippingAddress.trim()
        ? order.shippingAddress.trim()
        : "No shipping address was provided for this order.",
    payment: {
      status: base.paymentStatus,
      method:
        typeof payment?.paymentMethod === "string" && payment.paymentMethod.trim()
          ? payment.paymentMethod.trim()
          : typeof payment?.method === "string" && payment.method.trim()
            ? payment.method.trim()
            : typeof order.stripeSessionId === "string" &&
                order.stripeSessionId.trim()
              ? "stripe"
              : null,
      transactionId:
        typeof payment?.transactionId === "string" &&
        payment.transactionId.trim()
          ? payment.transactionId.trim()
          : null,
      amount: paymentAmount,
      paidAt: base.paidAt,
      stripeSessionId:
        typeof order.stripeSessionId === "string" && order.stripeSessionId.trim()
          ? order.stripeSessionId.trim()
          : null,
    },
    timeline: buildTimeline(
      order,
      base.orderStatus,
      base.paymentStatus,
      base.refund,
    ),
    refundHistory: [],
  };
}

function parseDateBoundary(
  value: string,
  fieldName: "dateFrom" | "dateTo",
): Date | undefined {
  if (!value) return undefined;
  if (!DATE_PATTERN.test(value)) {
    throw new AdminOrdersError(
      400,
      `Invalid ${fieldName}. Use YYYY-MM-DD format.`,
    );
  }
  const start = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(start.getTime()) ||
    start.toISOString().slice(0, 10) !== value
  ) {
    throw new AdminOrdersError(400, `Invalid ${fieldName} date`);
  }
  return fieldName === "dateFrom" ? start : new Date(start.getTime() + DAY_MS);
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
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < min) {
      throw new AdminOrdersError(400, `Invalid ${name} parameter`);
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

function parseOrdersQuery(
  rawQuery: Record<string, unknown>,
): AdminOrdersQuery {
  const { page, limit } = parsePagination({
    page: rawQuery.page,
    limit: rawQuery.limit,
  });

  const search = readQueryValue(rawQuery.q ?? rawQuery.search)
    .trim()
    .slice(0, MAX_SEARCH_LENGTH);
  const rawOrderStatus = readQueryValue(
    rawQuery.orderStatus ?? rawQuery.status,
  )
    .trim()
    .toLowerCase();
  const rawPaymentStatus = readQueryValue(rawQuery.paymentStatus)
    .trim()
    .toLowerCase();
  const rawDateFrom = readQueryValue(rawQuery.dateFrom).trim();
  const rawDateTo = readQueryValue(rawQuery.dateTo).trim();
  const rawSort = readQueryValue(rawQuery.sort).trim().toLowerCase() || "newest";

  if (
    rawOrderStatus &&
    rawOrderStatus !== "all" &&
    !SUPPORTED_ORDER_STATUSES.has(rawOrderStatus as AdminOrderStatus)
  ) {
    throw new AdminOrdersError(400, "Invalid order status filter");
  }

  if (
    rawPaymentStatus &&
    rawPaymentStatus !== "all" &&
    !SUPPORTED_PAYMENT_STATUSES.has(rawPaymentStatus as AdminPaymentStatus)
  ) {
    throw new AdminOrdersError(400, "Invalid payment status filter");
  }

  if (!(rawSort in SORT_OPTIONS)) {
    throw new AdminOrdersError(400, "Invalid order sort option");
  }

  const dateFrom = parseDateBoundary(rawDateFrom, "dateFrom");
  const dateTo = parseDateBoundary(rawDateTo, "dateTo");
  if (dateFrom && dateTo && dateFrom.getTime() >= dateTo.getTime()) {
    throw new AdminOrdersError(
      400,
      "dateFrom must be on or before dateTo",
    );
  }

  return {
    ...(search ? { search } : {}),
    ...(rawOrderStatus && rawOrderStatus !== "all"
      ? { orderStatus: rawOrderStatus as AdminOrderStatus }
      : {}),
    ...(rawPaymentStatus && rawPaymentStatus !== "all"
      ? { paymentStatus: rawPaymentStatus as AdminPaymentStatus }
      : {}),
    ...(dateFrom ? { dateFrom } : {}),
    ...(dateTo ? { dateTo } : {}),
    sort: SORT_OPTIONS[rawSort as AdminOrderSortKey],
    page,
    limit,
  };
}

function buildMeta(
  page: number,
  limit: number,
  total: number,
): AdminOrdersMeta {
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

export async function listAdminOrders(
  rawQuery: Record<string, unknown> = {},
): Promise<{ items: AdminOrder[]; meta: AdminOrdersMeta }> {
  const query = parseOrdersQuery(rawQuery);
  const result = await adminOrdersRepository.findOrders(query);

  return {
    items: result.items.map(serializeOrder),
    meta: buildMeta(query.page, query.limit, result.total),
  };
}

export async function getAdminOrder(
  orderId: string,
): Promise<AdminOrderDetail> {
  const objectId = parseObjectId(orderId, "order id");
  const [order, refundHistory] = await Promise.all([
    adminOrdersRepository.findOrderById(objectId),
    getOrderRefundHistory(objectId),
  ]);
  if (!order) {
    throw new AdminOrdersError(404, "Order not found");
  }
  return {
    ...serializeOrderDetail(order),
    refundHistory,
  };
}

export async function refundAdminOrder(
  orderId: string,
  actorId: string,
  rawBody: unknown,
): Promise<AdminOrderDetail> {
  const parsed = refundAdminOrderSchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const message =
      issue?.code === "unrecognized_keys"
        ? "Only a refund reason and optional amount can be provided."
        : issue?.path[0] === "reason"
          ? issue?.message || "Invalid refund reason"
          : issue?.path[0] === "amount"
            ? issue?.message || "Invalid refund amount"
            : issue?.message || "Invalid refund request";
    throw new AdminOrdersError(400, message);
  }

  const objectId = parseObjectId(orderId, "order id");
  const existing = await adminOrdersRepository.findOrderById(objectId);
  if (!existing) {
    throw new AdminOrdersError(404, "Order not found");
  }

  const detail = serializeOrderDetail(existing);
  if (!detail.refund.eligible) {
    throw new AdminOrdersError(
      409,
      detail.refund.ineligibleReason ??
        "This order is not eligible for a refund.",
    );
  }

  const reason = parsed.data.reason.trim();
  try {
    await createStripeRefundForOrder(objectId, actorId, reason, {
      amount: parsed.data.amount,
    });
  } catch (error) {
    if (error instanceof PaymentError) {
      throw new AdminOrdersError(error.status, error.message);
    }
    throw error;
  }

  const [refreshed, refundHistory] = await Promise.all([
    adminOrdersRepository.findOrderById(objectId),
    getOrderRefundHistory(objectId),
  ]);
  if (!refreshed) {
    throw new AdminOrdersError(404, "Order not found");
  }
  return {
    ...serializeOrderDetail(refreshed),
    refundHistory,
  };
}

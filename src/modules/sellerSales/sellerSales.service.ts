import { ObjectId } from "mongodb";
import { z } from "zod";
import { sellerSalesRepository } from "./sellerSales.repository.js";
import type {
  SellerSalesBuyerDocument,
  SellerSalesListingDocument,
  SellerSalesOrder,
  SellerSalesOrderDetail,
  SellerSalesOrderDocument,
  SellerSalesOrderStatus,
  SellerSalesPaymentDocument,
  SellerSalesPaymentStatus,
  SellerSalesQuery,
  SellerSalesSellerId,
  SellerSalesSortKey,
  SellerSalesTimelineItem,
  SellerSalesUpdatableStatus,
} from "./sellerSales.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const SUPPORTED_PAYMENT_STATUSES = new Set<SellerSalesPaymentStatus>([
  "unpaid",
  "pending",
  "paid",
  "failed",
  "refunded",
]);

const SUPPORTED_ORDER_STATUSES = new Set<SellerSalesOrderStatus>([
  "pending",
  "confirmed",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
]);

const SORT_OPTIONS: Record<SellerSalesSortKey, Record<string, 1 | -1>> = {
  newest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
};

const SHIPPED_FROM = ["confirmed", "processing"];

const trackingNumberSchema = z
  .string({ invalid_type_error: "Tracking number must be text" })
  .trim()
  .max(120, "Tracking number must be 120 characters or fewer")
  .optional();

const carrierSchema = z
  .string({ invalid_type_error: "Carrier must be text" })
  .trim()
  .max(80, "Carrier must be 80 characters or fewer")
  .optional();

const updateOrderStatusSchema = z
  .object({
    status: z.literal("shipped", {
      errorMap: () => ({
        message:
          'Sellers can only set status to "shipped". The buyer confirms delivery.',
      }),
    }),
    trackingNumber: trackingNumberSchema,
    carrier: carrierSchema,
  })
  .strict();

export class SellerSalesError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SellerSalesError";
    this.status = status;
  }
}

interface SellerIdentity {
  candidates: SellerSalesSellerId[];
  idSet: Set<string>;
}

interface OwnedOrderContext {
  order: SellerSalesOrderDocument;
  listing: SellerSalesListingDocument | null;
}

function getSellerIdentity(userId: string): SellerIdentity {
  if (!OBJECT_ID_PATTERN.test(userId)) {
    throw new SellerSalesError(400, "Invalid seller id");
  }

  const objectId = new ObjectId(userId);
  return {
    candidates: [userId, objectId],
    idSet: new Set([
      userId.toLowerCase(),
      objectId.toHexString().toLowerCase(),
    ]),
  };
}

function parseOrderId(orderId: string): ObjectId {
  if (!OBJECT_ID_PATTERN.test(orderId)) {
    throw new SellerSalesError(400, "Invalid order id");
  }
  return new ObjectId(orderId);
}

function readQueryValue(value: unknown): string {
  if (Array.isArray(value)) return readQueryValue(value[0]);
  if (typeof value === "string") return value;
  return "";
}

function parsePositiveInteger(
  value: unknown,
  fallback: number,
  max: number,
): number {
  const parsed = Number(readQueryValue(value));
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(max, Math.floor(parsed));
}

function normalizeId(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value);
}

function isLookupId(value: unknown): value is string | ObjectId {
  return typeof value === "string" || value instanceof ObjectId;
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

function getOrderStatus(order: SellerSalesOrderDocument): string {
  if (typeof order.status === "string" && order.status.trim()) {
    return order.status.trim().toLowerCase();
  }
  if (typeof order.orderStatus === "string" && order.orderStatus.trim()) {
    return order.orderStatus.trim().toLowerCase();
  }
  return "pending";
}

function getPaymentStatus(order: SellerSalesOrderDocument): string {
  if (typeof order.paymentStatus === "string" && order.paymentStatus.trim()) {
    return order.paymentStatus.trim().toLowerCase();
  }
  return "unpaid";
}

function getListingImages(listing: SellerSalesListingDocument | null): string[] {
  if (!listing || !Array.isArray(listing.images)) return [];
  return listing.images.filter(
    (image): image is string =>
      typeof image === "string" && image.trim().length > 0,
  );
}

function getSnapshotImage(
  order: SellerSalesOrderDocument,
  listing: SellerSalesListingDocument | null,
): string | null {
  const snapshotImage = order.listingSnapshot?.image;
  if (typeof snapshotImage === "string" && snapshotImage.trim()) {
    return snapshotImage.trim();
  }
  return getListingImages(listing)[0] ?? null;
}

function getProductTitle(
  order: SellerSalesOrderDocument,
  listing: SellerSalesListingDocument | null,
): string {
  return (
    order.listingSnapshot?.title?.trim() ||
    listing?.title?.trim() ||
    "Listing unavailable"
  );
}

function getAllowedNextStatuses(
  orderStatus: string,
  paymentStatus: string,
): SellerSalesUpdatableStatus[] {
  if (paymentStatus !== "paid") return [];
  if (orderStatus === "confirmed" || orderStatus === "processing") {
    return ["shipped"];
  }
  return [];
}

function serializeSale(
  order: SellerSalesOrderDocument,
  buyer: SellerSalesBuyerDocument | undefined,
  listing: SellerSalesListingDocument | null | undefined,
): SellerSalesOrder {
  const currentListing = listing ?? null;
  const orderStatus = getOrderStatus(order);
  const paymentStatus = getPaymentStatus(order);
  const amount =
    order.amount !== undefined && order.amount !== null
      ? toNumber(order.amount)
      : toNumber(order.listingSnapshot?.price ?? currentListing?.price);

  return {
    _id: order._id.toHexString(),
    orderNumber:
      typeof order.orderNumber === "string" && order.orderNumber.trim()
        ? order.orderNumber.trim()
        : null,
    listingId: normalizeId(order.listingId) || null,
    productTitle: getProductTitle(order, currentListing),
    productImage: getSnapshotImage(order, currentListing),
    buyerName:
      buyer?.name?.trim() || buyer?.email?.trim() || "Unknown buyer",
    buyerPhone: buyer?.phone?.trim() || "",
    amount,
    paymentStatus,
    orderStatus,
    createdAt: toIsoString(order.createdAt),
    paidAt: toNullableIsoString(order.paidAt),
    allowedNextStatuses: getAllowedNextStatuses(orderStatus, paymentStatus),
  };
}

function buildTimeline(
  order: SellerSalesOrderDocument,
  orderStatus: string,
  paymentStatus: string,
): SellerSalesTimelineItem[] {
  const createdAt = toNullableIsoString(order.createdAt);
  const updatedAt = toNullableIsoString(order.updatedAt);
  const paidAt = toNullableIsoString(order.paidAt);
  const shippedAt = toNullableIsoString(order.shippedAt);
  const deliveredAt = toNullableIsoString(order.deliveredAt);

  if (orderStatus === "cancelled") {
    return [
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
        description: paymentStatus === "paid"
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
          toNullableIsoString(order.cancelledAt) ??
          updatedAt ??
          createdAt,
        completed: true,
      },
    ];
  }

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
      description: "Payment was confirmed through Stripe and the order was accepted.",
      rank: 1,
      date: paidAt ?? (currentRank === 1 ? updatedAt : null),
    },
  ];

  if (orderStatus === "processing") {
    steps.push({
      status: "processing",
      label: "Processing",
      description: "The order is being prepared for shipment.",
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

  return steps.map((step) => ({
    status: step.status,
    label: step.label,
    description: step.description,
    date: step.date,
    completed: currentRank >= step.rank,
  }));
}

function serializeSaleDetail(
  order: SellerSalesOrderDocument,
  buyer: SellerSalesBuyerDocument | undefined,
  listing: SellerSalesListingDocument | null | undefined,
  payment: SellerSalesPaymentDocument | null,
): SellerSalesOrderDetail {
  const currentListing = listing ?? null;
  const base = serializeSale(order, buyer, currentListing);
  const snapshot = order.listingSnapshot;
  const orderStatus = getOrderStatus(order);
  const paymentStatus = getPaymentStatus(order);
  const snapshotPrice =
    typeof snapshot?.price === "number" && Number.isFinite(snapshot.price)
      ? snapshot.price
      : toNumber(currentListing?.price);
  const paymentAmount =
    order.amount !== undefined && order.amount !== null
      ? toNumber(order.amount)
      : toNumber(payment?.amount ?? snapshotPrice);
  const buyerImage =
    typeof buyer?.image === "string" && buyer.image.trim()
      ? buyer.image.trim()
      : typeof buyer?.profileImage === "string" && buyer.profileImage.trim()
        ? buyer.profileImage.trim()
        : null;

  return {
    ...base,
    updatedAt: toIsoString(order.updatedAt ?? order.createdAt),
    shippedAt: toNullableIsoString(order.shippedAt),
    deliveredAt: toNullableIsoString(order.deliveredAt),
    carrier:
      typeof order.carrier === "string" && order.carrier.trim()
        ? order.carrier.trim()
        : null,
    trackingNumber:
      typeof order.trackingNumber === "string" && order.trackingNumber.trim()
        ? order.trackingNumber.trim()
        : null,
    buyer: {
      id: buyer ? normalizeId(buyer._id) : normalizeId(order.buyerId),
      name: base.buyerName,
      email: buyer?.email?.trim() || "",
      phone: base.buyerPhone,
      image: buyerImage,
    },
    product: {
      listingId: normalizeId(order.listingId) || null,
      title: base.productTitle,
      image: base.productImage,
      price: snapshotPrice,
      condition:
        snapshot?.condition?.trim() ||
        currentListing?.condition?.trim() ||
        "",
      categoryId:
        snapshot?.categoryId?.trim() ||
        currentListing?.categoryId?.trim() ||
        "",
      location:
        snapshot?.location?.trim() ||
        currentListing?.location?.trim() ||
        "",
      quantity: Math.max(1, Math.trunc(toNumber(order.quantity) || 1)),
    },
    shippingAddress:
      typeof order.shippingAddress === "string" && order.shippingAddress.trim()
        ? order.shippingAddress.trim()
        : "No shipping address was provided for this order.",
    payment: {
      status: paymentStatus,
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
      paidAt: toNullableIsoString(order.paidAt),
    },
    timeline: buildTimeline(order, orderStatus, paymentStatus),
  };
}

async function populateSales(
  orders: SellerSalesOrderDocument[],
): Promise<SellerSalesOrder[]> {
  if (!orders.length) return [];

  const buyerIds = orders.map((order) => order.buyerId).filter(isLookupId);
  const listingIds = orders
    .map((order) => order.listingId)
    .filter(isLookupId);

  const [buyers, listings] = await Promise.all([
    sellerSalesRepository.findBuyersByIds(buyerIds),
    sellerSalesRepository.findListingsByIds(listingIds),
  ]);

  const buyersById = new Map(
    buyers.map((buyer) => [normalizeId(buyer._id), buyer]),
  );
  const listingsById = new Map(
    listings.map((listing) => [normalizeId(listing._id), listing]),
  );

  return orders.map((order) =>
    serializeSale(
      order,
      buyersById.get(normalizeId(order.buyerId)),
      listingsById.get(normalizeId(order.listingId)),
    ),
  );
}

function parseDateRange(value: string): { from: Date; to: Date } {
  if (!DATE_PATTERN.test(value)) {
    throw new SellerSalesError(
      400,
      "Invalid date filter. Use YYYY-MM-DD format.",
    );
  }

  const start = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(start.getTime()) ||
    start.toISOString().slice(0, 10) !== value
  ) {
    throw new SellerSalesError(400, "Invalid date filter");
  }

  return { from: start, to: new Date(start.getTime() + DAY_MS) };
}

function parseSalesQuery(rawQuery: Record<string, unknown>): SellerSalesQuery {
  const search = readQueryValue(rawQuery.q ?? rawQuery.search)
    .trim()
    .slice(0, 120);
  const rawPaymentStatus = readQueryValue(rawQuery.paymentStatus)
    .trim()
    .toLowerCase();
  const rawOrderStatus = readQueryValue(rawQuery.orderStatus)
    .trim()
    .toLowerCase();
  const rawDate = readQueryValue(rawQuery.date).trim();
  const sortKey = (readQueryValue(rawQuery.sort).trim().toLowerCase() ||
    "newest") as SellerSalesSortKey;

  if (
    rawPaymentStatus &&
    rawPaymentStatus !== "all" &&
    !SUPPORTED_PAYMENT_STATUSES.has(
      rawPaymentStatus as SellerSalesPaymentStatus,
    )
  ) {
    throw new SellerSalesError(400, "Invalid payment status filter");
  }

  if (
    rawOrderStatus &&
    rawOrderStatus !== "all" &&
    !SUPPORTED_ORDER_STATUSES.has(rawOrderStatus as SellerSalesOrderStatus)
  ) {
    throw new SellerSalesError(400, "Invalid order status filter");
  }

  if (!(sortKey in SORT_OPTIONS)) {
    throw new SellerSalesError(400, "Invalid sales sort option");
  }

  const dateRange =
    rawDate && rawDate !== "all" ? parseDateRange(rawDate) : null;

  return {
    ...(search ? { search } : {}),
    ...(rawPaymentStatus && rawPaymentStatus !== "all"
      ? { paymentStatus: rawPaymentStatus as SellerSalesPaymentStatus }
      : {}),
    ...(rawOrderStatus && rawOrderStatus !== "all"
      ? { orderStatus: rawOrderStatus as SellerSalesOrderStatus }
      : {}),
    ...(dateRange ? { dateFrom: dateRange.from, dateTo: dateRange.to } : {}),
    sort: SORT_OPTIONS[sortKey],
    page: parsePositiveInteger(rawQuery.page, 1, 1_000_000),
    limit: parsePositiveInteger(rawQuery.limit, 10, 50),
  };
}

export async function getSellerSales(
  userId: string,
  rawQuery: Record<string, unknown>,
) {
  const identity = getSellerIdentity(userId);
  const query = parseSalesQuery(rawQuery);

  const matchingListingIds = query.search
    ? await sellerSalesRepository.findListingIdsByTitle(
        identity.candidates,
        query.search,
      )
    : [];

  const result = await sellerSalesRepository.findSales(
    identity.candidates,
    query,
    matchingListingIds,
  );
  const items = await populateSales(result.items);
  const totalPages = Math.ceil(result.total / query.limit);

  return {
    items,
    meta: {
      page: query.page,
      limit: query.limit,
      total: result.total,
      totalPages,
      hasNextPage: query.page < totalPages,
      hasPreviousPage: query.page > 1,
    },
  };
}

async function getOwnedOrderContext(
  identity: SellerIdentity,
  orderId: ObjectId,
): Promise<OwnedOrderContext> {
  const order = await sellerSalesRepository.findOrderById(orderId);
  if (!order) {
    throw new SellerSalesError(404, "Order not found");
  }

  const orderHasSeller = order.sellerId !== undefined && order.sellerId !== null;
  if (
    !orderHasSeller ||
    !identity.idSet.has(normalizeId(order.sellerId).toLowerCase())
  ) {
    throw new SellerSalesError(404, "Order not found");
  }

  const listing = order.listingId
    ? ((
        await sellerSalesRepository.findListingsByIds([order.listingId])
      )[0] ?? null)
    : null;

  const ownedListing =
    listing &&
    listing.sellerId !== undefined &&
    listing.sellerId !== null &&
    identity.idSet.has(normalizeId(listing.sellerId).toLowerCase())
      ? listing
      : null;

  return { order, listing: ownedListing };
}

export async function getSellerSale(
  userId: string,
  orderId: string,
): Promise<SellerSalesOrderDetail> {
  const identity = getSellerIdentity(userId);
  const objectId = parseOrderId(orderId);
  const { order, listing } = await getOwnedOrderContext(identity, objectId);

  const [buyers, payment] = await Promise.all([
    isLookupId(order.buyerId)
      ? sellerSalesRepository.findBuyersByIds([order.buyerId])
      : Promise.resolve([] as SellerSalesBuyerDocument[]),
    sellerSalesRepository.findLatestPaymentForOrder(objectId),
  ]);

  return serializeSaleDetail(order, buyers[0], listing, payment);
}

export async function updateSellerSaleStatus(
  userId: string,
  orderId: string,
  rawBody: unknown,
): Promise<SellerSalesOrderDetail> {
  const identity = getSellerIdentity(userId);
  const objectId = parseOrderId(orderId);

  const parsed = updateOrderStatusSchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const message =
      issue?.code === "unrecognized_keys"
        ? "Only status, trackingNumber, and carrier can be provided."
        : issue?.path[0] === "status"
          ? 'Sellers can only set status to "shipped". The buyer confirms delivery.'
          : issue?.message || "Invalid status update.";
    throw new SellerSalesError(400, message);
  }

  const { order, listing } = await getOwnedOrderContext(identity, objectId);
  const currentStatus = getOrderStatus(order);
  const currentPaymentStatus = getPaymentStatus(order);

  if (currentStatus === "shipped") {
    throw new SellerSalesError(409, "Order is already marked as shipped.");
  }
  if (currentStatus === "delivered") {
    throw new SellerSalesError(
      409,
      "This order has already been delivered.",
    );
  }
  if (currentStatus === "cancelled") {
    throw new SellerSalesError(409, "Cancelled orders cannot be updated.");
  }
  if (currentPaymentStatus !== "paid") {
    throw new SellerSalesError(
      409,
      "Only paid orders can be marked as shipped.",
    );
  }

  if (!SHIPPED_FROM.includes(currentStatus)) {
    throw new SellerSalesError(
      409,
      `Orders with status "${currentStatus}" cannot be marked as shipped.`,
    );
  }

  const trackingNumber = parsed.data.trackingNumber || undefined;
  const carrier = parsed.data.carrier || undefined;
  const updated = await sellerSalesRepository.updateOrderStatus(
    objectId,
    identity.candidates,
    SHIPPED_FROM,
    { trackingNumber, carrier },
    new Date(),
  );

  if (!updated) {
    throw new SellerSalesError(
      409,
      "Order status could not be updated. Please refresh and try again.",
    );
  }

  const [buyers, payment] = await Promise.all([
    isLookupId(updated.buyerId)
      ? sellerSalesRepository.findBuyersByIds([updated.buyerId])
      : Promise.resolve([] as SellerSalesBuyerDocument[]),
    sellerSalesRepository.findLatestPaymentForOrder(objectId),
  ]);

  return serializeSaleDetail(updated, buyers[0], listing, payment);
}

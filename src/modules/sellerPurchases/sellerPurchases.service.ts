import { ObjectId } from "mongodb";
import { sellerPurchasesRepository } from "./sellerPurchases.repository.js";
import type {
  SellerPurchaseDetail,
  SellerPurchaseListingDocument,
  SellerPurchaseOrderDocument,
  SellerPurchaseOrderStatus,
  SellerPurchasePaymentDocument,
  SellerPurchasePaymentStatus,
  SellerPurchaseSeller,
  SellerPurchaseSortKey,
  SellerPurchaseTimelineItem,
  SellerPurchasesQuery,
  SellerPurchasesUserId,
  SellerPurchaseUserDocument,
} from "./sellerPurchases.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const SUPPORTED_PAYMENT_STATUSES = new Set<SellerPurchasePaymentStatus>([
  "unpaid",
  "pending",
  "paid",
  "failed",
  "refunded",
]);

const SUPPORTED_ORDER_STATUSES = new Set<SellerPurchaseOrderStatus>([
  "pending",
  "confirmed",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
]);

const SORT_OPTIONS: Record<
  SellerPurchaseSortKey,
  Record<string, 1 | -1>
> = {
  newest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
};

export class SellerPurchasesError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SellerPurchasesError";
    this.status = status;
  }
}

interface BuyerIdentity {
  candidates: SellerPurchasesUserId[];
  idSet: Set<string>;
}

interface BuyerOrderContext {
  order: SellerPurchaseOrderDocument;
  listing: SellerPurchaseListingDocument | null;
}

function getBuyerIdentity(userId: string): BuyerIdentity {
  if (!OBJECT_ID_PATTERN.test(userId)) {
    throw new SellerPurchasesError(400, "Invalid buyer id");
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
    throw new SellerPurchasesError(400, "Invalid order id");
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

function getOrderStatus(order: SellerPurchaseOrderDocument): string {
  if (typeof order.status === "string" && order.status.trim()) {
    return order.status.trim().toLowerCase();
  }
  if (typeof order.orderStatus === "string" && order.orderStatus.trim()) {
    return order.orderStatus.trim().toLowerCase();
  }
  return "pending";
}

function getPaymentStatus(order: SellerPurchaseOrderDocument): string {
  if (typeof order.paymentStatus === "string" && order.paymentStatus.trim()) {
    return order.paymentStatus.trim().toLowerCase();
  }
  return "unpaid";
}

function getListingImages(
  listing: SellerPurchaseListingDocument | null,
): string[] {
  if (!listing || !Array.isArray(listing.images)) return [];
  return listing.images.filter(
    (image): image is string =>
      typeof image === "string" && image.trim().length > 0,
  );
}

function getSnapshotImage(
  order: SellerPurchaseOrderDocument,
  listing: SellerPurchaseListingDocument | null,
): string | null {
  const snapshotImage = order.listingSnapshot?.image;
  if (typeof snapshotImage === "string" && snapshotImage.trim()) {
    return snapshotImage.trim();
  }
  return getListingImages(listing)[0] ?? null;
}

function getProductTitle(
  order: SellerPurchaseOrderDocument,
  listing: SellerPurchaseListingDocument | null,
): string {
  return (
    order.listingSnapshot?.title?.trim() ||
    listing?.title?.trim() ||
    "Listing unavailable"
  );
}

function getUserImage(
  user: SellerPurchaseUserDocument | undefined,
): string | null {
  const image =
    typeof user?.image === "string" && user.image.trim()
      ? user.image.trim()
      : typeof user?.profileImage === "string" && user.profileImage.trim()
        ? user.profileImage.trim()
        : "";
  return image || null;
}

function getUserLocation(
  user: SellerPurchaseUserDocument | undefined,
): string {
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

function serializePurchase(
  order: SellerPurchaseOrderDocument,
  seller: SellerPurchaseUserDocument | undefined,
  listing: SellerPurchaseListingDocument | null | undefined,
) {
  const currentListing = listing ?? null;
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
    sellerId: normalizeId(order.sellerId) || null,
    sellerName:
      seller?.name?.trim() || seller?.email?.trim() || "Unknown seller",
    amount,
    paymentStatus: getPaymentStatus(order),
    orderStatus: getOrderStatus(order),
    createdAt: toIsoString(order.createdAt),
    paidAt: toNullableIsoString(order.paidAt),
  };
}

function buildTimeline(
  order: SellerPurchaseOrderDocument,
  orderStatus: string,
  paymentStatus: string,
): SellerPurchaseTimelineItem[] {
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
        description: "You placed this order and checkout was started.",
        date: createdAt,
        completed: true,
      },
      {
        status: "confirmed",
        label: "Payment confirmed",
        description:
          paymentStatus === "paid"
            ? "Your payment was confirmed through Stripe."
            : "Payment was not confirmed for this order.",
        date: paidAt,
        completed: Boolean(paidAt) || paymentStatus === "paid",
      },
      {
        status: "cancelled",
        label: "Order cancelled",
        description: "This order was cancelled and will not be fulfilled.",
        date: toNullableIsoString(order.cancelledAt) ?? updatedAt ?? createdAt,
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
          ? "You placed this order."
          : "Order placed and awaiting payment confirmation.",
      rank: 0,
      date: createdAt,
    },
    {
      status: "confirmed",
      label: "Payment confirmed",
      description:
        "Your payment was confirmed through Stripe and the order was accepted.",
      rank: 1,
      date: paidAt ?? (currentRank === 1 ? updatedAt : null),
    },
  ];

  if (orderStatus === "processing") {
    steps.push({
      status: "processing",
      label: "Processing",
      description: "The seller is preparing your order for shipment.",
      rank: 2,
      date: updatedAt,
    });
  }

  steps.push(
    {
      status: "shipped",
      label: "Shipped",
      description: "The seller marked your order as shipped.",
      rank: 3,
      date: shippedAt ?? (currentRank === 3 ? updatedAt : null),
    },
    {
      status: "delivered",
      label: "Delivered",
      description: "Your order was delivered.",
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

function serializePurchaseDetail(
  order: SellerPurchaseOrderDocument,
  seller: SellerPurchaseUserDocument | undefined,
  buyer: SellerPurchaseUserDocument | undefined,
  listing: SellerPurchaseListingDocument | null | undefined,
  payment: SellerPurchasePaymentDocument | null,
): SellerPurchaseDetail {
  const currentListing = listing ?? null;
  const base = serializePurchase(order, seller, currentListing);
  const snapshot = order.listingSnapshot;
  const snapshotPrice =
    typeof snapshot?.price === "number" && Number.isFinite(snapshot.price)
      ? snapshot.price
      : toNumber(currentListing?.price);
  const paymentAmount =
    order.amount !== undefined && order.amount !== null
      ? toNumber(order.amount)
      : toNumber(payment?.amount ?? snapshotPrice);

  const sellerInfo: SellerPurchaseSeller = {
    id: seller ? normalizeId(seller._id) : normalizeId(order.sellerId),
    name: base.sellerName,
    email: seller?.email?.trim() || "",
    phone: seller?.phone?.trim() || "",
    image: getUserImage(seller),
    location: getUserLocation(seller),
  };

  return {
    ...base,
    updatedAt: toIsoString(order.updatedAt ?? order.createdAt),
    seller: sellerInfo,
    buyer: {
      id: buyer ? normalizeId(buyer._id) : normalizeId(order.buyerId),
      name: buyer?.name?.trim() || "You",
      email: buyer?.email?.trim() || "",
      phone: buyer?.phone?.trim() || "",
      image: getUserImage(buyer),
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
      status: getPaymentStatus(order),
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
    timeline: buildTimeline(
      order,
      getOrderStatus(order),
      getPaymentStatus(order),
    ),
  };
}

async function populatePurchases(
  orders: SellerPurchaseOrderDocument[],
) {
  if (!orders.length) return [];

  const sellerIds = orders.map((order) => order.sellerId).filter(isLookupId);
  const listingIds = orders
    .map((order) => order.listingId)
    .filter(isLookupId);

  const [sellers, listings] = await Promise.all([
    sellerPurchasesRepository.findUsersByIds(sellerIds),
    sellerPurchasesRepository.findListingsByIds(listingIds),
  ]);

  const sellersById = new Map(
    sellers.map((seller) => [normalizeId(seller._id), seller]),
  );
  const listingsById = new Map(
    listings.map((listing) => [normalizeId(listing._id), listing]),
  );

  return orders.map((order) =>
    serializePurchase(
      order,
      sellersById.get(normalizeId(order.sellerId)),
      listingsById.get(normalizeId(order.listingId)),
    ),
  );
}

function parseDateRange(value: string): { from: Date; to: Date } {
  if (!DATE_PATTERN.test(value)) {
    throw new SellerPurchasesError(
      400,
      "Invalid date filter. Use YYYY-MM-DD format.",
    );
  }

  const start = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(start.getTime()) ||
    start.toISOString().slice(0, 10) !== value
  ) {
    throw new SellerPurchasesError(400, "Invalid date filter");
  }

  return { from: start, to: new Date(start.getTime() + DAY_MS) };
}

function parsePurchasesQuery(
  rawQuery: Record<string, unknown>,
): SellerPurchasesQuery {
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
    "newest") as SellerPurchaseSortKey;

  if (
    rawPaymentStatus &&
    rawPaymentStatus !== "all" &&
    !SUPPORTED_PAYMENT_STATUSES.has(
      rawPaymentStatus as SellerPurchasePaymentStatus,
    )
  ) {
    throw new SellerPurchasesError(400, "Invalid payment status filter");
  }

  if (
    rawOrderStatus &&
    rawOrderStatus !== "all" &&
    !SUPPORTED_ORDER_STATUSES.has(
      rawOrderStatus as SellerPurchaseOrderStatus,
    )
  ) {
    throw new SellerPurchasesError(400, "Invalid order status filter");
  }

  if (!(sortKey in SORT_OPTIONS)) {
    throw new SellerPurchasesError(400, "Invalid purchases sort option");
  }

  const dateRange =
    rawDate && rawDate !== "all" ? parseDateRange(rawDate) : null;

  return {
    ...(search ? { search } : {}),
    ...(rawPaymentStatus && rawPaymentStatus !== "all"
      ? { paymentStatus: rawPaymentStatus as SellerPurchasePaymentStatus }
      : {}),
    ...(rawOrderStatus && rawOrderStatus !== "all"
      ? { orderStatus: rawOrderStatus as SellerPurchaseOrderStatus }
      : {}),
    ...(dateRange ? { dateFrom: dateRange.from, dateTo: dateRange.to } : {}),
    sort: SORT_OPTIONS[sortKey],
    page: parsePositiveInteger(rawQuery.page, 1, 1_000_000),
    limit: parsePositiveInteger(rawQuery.limit, 10, 50),
  };
}

export async function getSellerPurchases(
  userId: string,
  rawQuery: Record<string, unknown>,
) {
  const identity = getBuyerIdentity(userId);
  const query = parsePurchasesQuery(rawQuery);

  const matchingListingIds = query.search
    ? await sellerPurchasesRepository.findListingIdsByTitle(
        identity.candidates,
        query.search,
      )
    : [];

  const result = await sellerPurchasesRepository.findPurchases(
    identity.candidates,
    query,
    matchingListingIds,
  );
  const items = await populatePurchases(result.items);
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

async function getBuyerOrderContext(
  identity: BuyerIdentity,
  orderId: ObjectId,
): Promise<BuyerOrderContext> {
  const order = await sellerPurchasesRepository.findOrderById(orderId);
  if (!order) {
    throw new SellerPurchasesError(404, "Order not found");
  }

  // Purchases are scoped strictly to the authenticated buyer. The seller of
  // the order is irrelevant here, so never filter by sellerId.
  const buyerId = normalizeId(order.buyerId).toLowerCase();
  if (!buyerId || !identity.idSet.has(buyerId)) {
    throw new SellerPurchasesError(404, "Order not found");
  }

  const listing = order.listingId
    ? ((
        await sellerPurchasesRepository.findListingsByIds([order.listingId])
      )[0] ?? null)
    : null;

  return { order, listing };
}

export async function getSellerPurchase(
  userId: string,
  orderId: string,
): Promise<SellerPurchaseDetail> {
  const identity = getBuyerIdentity(userId);
  const objectId = parseOrderId(orderId);
  const { order, listing } = await getBuyerOrderContext(identity, objectId);

  const [sellers, buyers, payment] = await Promise.all([
    isLookupId(order.sellerId)
      ? sellerPurchasesRepository.findUsersByIds([order.sellerId])
      : Promise.resolve([] as SellerPurchaseUserDocument[]),
    isLookupId(order.buyerId)
      ? sellerPurchasesRepository.findUsersByIds([order.buyerId])
      : Promise.resolve([] as SellerPurchaseUserDocument[]),
    sellerPurchasesRepository.findLatestPaymentForOrder(objectId),
  ]);

  return serializePurchaseDetail(
    order,
    sellers[0],
    buyers[0],
    listing,
    payment,
  );
}

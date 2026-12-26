import { ObjectId } from "mongodb";
import { buyerOrdersRepository } from "./orders.repository.js";
import type {
  BuyerOrderDetail,
  BuyerOrderDocument,
  BuyerOrderListingDocument,
  BuyerOrderPaymentDocument,
  BuyerOrderSellerDocument,
  BuyerOrderSummary,
  BuyerOrderTimelineItem,
  BuyerOrderUserId,
} from "./orders.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

export class BuyerOrdersError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "BuyerOrdersError";
    this.status = status;
  }
}

interface BuyerIdentity {
  candidates: BuyerOrderUserId[];
  idSet: Set<string>;
}

interface BuyerOrderContext {
  order: BuyerOrderDocument;
  listing: BuyerOrderListingDocument | null;
}

function getBuyerIdentity(userId: string): BuyerIdentity {
  if (!OBJECT_ID_PATTERN.test(userId)) {
    throw new BuyerOrdersError(400, "Invalid buyer id");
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
    throw new BuyerOrdersError(400, "Invalid order id");
  }
  return new ObjectId(orderId);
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

function getOrderStatus(order: BuyerOrderDocument): string {
  if (typeof order.status === "string" && order.status.trim()) {
    return order.status.trim().toLowerCase();
  }
  if (typeof order.orderStatus === "string" && order.orderStatus.trim()) {
    return order.orderStatus.trim().toLowerCase();
  }
  return "pending";
}

function getPaymentStatus(order: BuyerOrderDocument): string {
  if (typeof order.paymentStatus === "string" && order.paymentStatus.trim()) {
    return order.paymentStatus.trim().toLowerCase();
  }
  return "unpaid";
}

function getListingImages(
  listing: BuyerOrderListingDocument | null,
): string[] {
  if (!listing || !Array.isArray(listing.images)) return [];
  return listing.images.filter(
    (image): image is string =>
      typeof image === "string" && image.trim().length > 0,
  );
}

function getSnapshotImage(
  order: BuyerOrderDocument,
  listing: BuyerOrderListingDocument | null,
): string | null {
  const snapshotImage = order.listingSnapshot?.image;
  if (typeof snapshotImage === "string" && snapshotImage.trim()) {
    return snapshotImage.trim();
  }
  return getListingImages(listing)[0] ?? null;
}

function getProductTitle(
  order: BuyerOrderDocument,
  listing: BuyerOrderListingDocument | null,
): string {
  return (
    order.listingSnapshot?.title?.trim() ||
    listing?.title?.trim() ||
    "Listing unavailable"
  );
}

function getListingPrice(
  order: BuyerOrderDocument,
  listing: BuyerOrderListingDocument | null,
): number {
  const snapshotPrice = order.listingSnapshot?.price;
  if (typeof snapshotPrice === "number" && Number.isFinite(snapshotPrice)) {
    return snapshotPrice;
  }
  if (
    listing &&
    typeof listing.price === "number" &&
    Number.isFinite(listing.price)
  ) {
    return listing.price;
  }
  return toNumber(order.amount);
}

function getOrderAmount(
  order: BuyerOrderDocument,
  listing: BuyerOrderListingDocument | null,
): number {
  if (
    order.amount !== undefined &&
    order.amount !== null &&
    Number.isFinite(Number(order.amount))
  ) {
    return Number(order.amount);
  }
  return getListingPrice(order, listing);
}

function getSellerImage(
  seller: BuyerOrderSellerDocument | undefined,
): string | null {
  const image =
    typeof seller?.image === "string" && seller.image.trim()
      ? seller.image.trim()
      : typeof seller?.profileImage === "string" &&
          seller.profileImage.trim()
        ? seller.profileImage.trim()
        : "";
  return image || null;
}

function getSellerLocation(
  seller: BuyerOrderSellerDocument | undefined,
  listing: BuyerOrderListingDocument | null,
  order: BuyerOrderDocument,
): string {
  if (seller) {
    const address = seller.address;
    if (typeof address === "string" && address.trim()) {
      return address.trim();
    }
    if (address && typeof address === "object" && !Array.isArray(address)) {
      if (
        typeof address.fullAddress === "string" &&
        address.fullAddress.trim()
      ) {
        return address.fullAddress.trim();
      }
      const joined = [address.area, address.district, address.division]
        .map((part) => (typeof part === "string" ? part.trim() : ""))
        .filter(Boolean)
        .join(", ");
      if (joined) return joined;
    }
  }

  return (
    order.listingSnapshot?.location?.trim() ||
    listing?.location?.trim() ||
    ""
  );
}

function serializeOrderSummary(
  order: BuyerOrderDocument,
  listing: BuyerOrderListingDocument | null | undefined,
): BuyerOrderSummary {
  const currentListing = listing ?? null;
  return {
    _id: order._id.toHexString(),
    orderNumber:
      typeof order.orderNumber === "string" && order.orderNumber.trim()
        ? order.orderNumber.trim()
        : null,
    listing: {
      _id: normalizeId(order.listingId) || null,
      title: getProductTitle(order, currentListing),
      image: getSnapshotImage(order, currentListing),
    },
    quantity: Math.max(1, Math.trunc(toNumber(order.quantity) || 1)),
    totalAmount: getOrderAmount(order, currentListing),
    paymentStatus: getPaymentStatus(order),
    orderStatus: getOrderStatus(order),
    createdAt: toIsoString(order.createdAt),
  };
}

function buildTimeline(
  order: BuyerOrderDocument,
  orderStatus: string,
  paymentStatus: string,
): BuyerOrderTimelineItem[] {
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
  const trackingParts = [
    typeof order.carrier === "string" && order.carrier.trim()
      ? `Carrier: ${order.carrier.trim()}`
      : "",
    typeof order.trackingNumber === "string" && order.trackingNumber.trim()
      ? `Tracking: ${order.trackingNumber.trim()}`
      : "",
  ].filter(Boolean);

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
      description:
        trackingParts.length > 0
          ? `The seller marked your order as shipped. ${trackingParts.join(" · ")}`
          : "The seller marked your order as shipped.",
      rank: 3,
      date: shippedAt ?? (currentRank === 3 ? updatedAt : null),
    },
    {
      status: "delivered",
      label: "Delivered",
      description:
        orderStatus === "delivered"
          ? "You confirmed that this order was delivered."
          : "Confirm delivery after receiving your order.",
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

function serializeOrderDetail(
  order: BuyerOrderDocument,
  listing: BuyerOrderListingDocument | null | undefined,
  seller: BuyerOrderSellerDocument | undefined,
  payment: BuyerOrderPaymentDocument | null,
): BuyerOrderDetail {
  const currentListing = listing ?? null;
  const orderStatus = getOrderStatus(order);
  const paymentStatus = getPaymentStatus(order);
  const snapshot = order.listingSnapshot;
  const productPrice = getListingPrice(order, currentListing);
  const paymentMethod =
    typeof payment?.paymentMethod === "string" && payment.paymentMethod.trim()
      ? payment.paymentMethod.trim()
      : typeof payment?.method === "string" && payment.method.trim()
        ? payment.method.trim()
        : typeof order.stripeSessionId === "string" &&
            order.stripeSessionId.trim()
          ? "stripe"
          : null;
  const transactionId =
    typeof payment?.transactionId === "string" && payment.transactionId.trim()
      ? payment.transactionId.trim()
      : typeof order.stripePaymentIntentId === "string" &&
          order.stripePaymentIntentId.trim()
        ? order.stripePaymentIntentId.trim()
        : null;

  return {
    ...serializeOrderSummary(order, currentListing),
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
    listing: {
      _id: normalizeId(order.listingId) || null,
      title: getProductTitle(order, currentListing),
      image: getSnapshotImage(order, currentListing),
      price: productPrice,
      condition:
        snapshot?.condition?.trim() ||
        currentListing?.condition?.trim() ||
        "",
    },
    seller: {
      name:
        seller?.name?.trim() || seller?.email?.trim() || "Unknown seller",
      email: seller?.email?.trim() || "",
      phone: seller?.phone?.trim() || "",
      image: getSellerImage(seller),
      location: getSellerLocation(seller, currentListing, order),
    },
    shippingAddress:
      typeof order.shippingAddress === "string" &&
      order.shippingAddress.trim()
        ? order.shippingAddress.trim()
        : "No shipping address was provided for this order.",
    payment: {
      status: paymentStatus,
      method: paymentMethod,
      transactionId,
      amount:
        order.amount !== undefined &&
        order.amount !== null &&
        Number.isFinite(Number(order.amount))
          ? Number(order.amount)
          : toNumber(payment?.amount ?? productPrice),
      paidAt:
        toNullableIsoString(order.paidAt) ??
        toNullableIsoString(payment?.paidAt),
    },
    timeline: buildTimeline(order, orderStatus, paymentStatus),
  };
}

async function populateOrders(
  orders: BuyerOrderDocument[],
): Promise<BuyerOrderSummary[]> {
  if (!orders.length) return [];

  const listingIds = orders
    .map((order) => order.listingId)
    .filter(isLookupId);
  const listings = await buyerOrdersRepository.findListingsByIds(listingIds);
  const listingsById = new Map(
    listings.map((listing) => [normalizeId(listing._id), listing]),
  );

  return orders.map((order) =>
    serializeOrderSummary(
      order,
      listingsById.get(normalizeId(order.listingId)),
    ),
  );
}

async function getOrderContext(
  identity: BuyerIdentity,
  orderId: ObjectId,
): Promise<BuyerOrderContext> {
  const order = await buyerOrdersRepository.findOrderById(orderId);
  if (
    !order ||
    !order.buyerId ||
    !identity.idSet.has(normalizeId(order.buyerId).toLowerCase())
  ) {
    throw new BuyerOrdersError(404, "Order not found");
  }

  const listing = order.listingId
    ? ((
        await buyerOrdersRepository.findListingsByIds([order.listingId])
      )[0] ?? null)
    : null;

  return { order, listing };
}

async function loadOrderDetail(
  order: BuyerOrderDocument,
  listing: BuyerOrderListingDocument | null,
): Promise<BuyerOrderDetail> {
  const [sellers, payment] = await Promise.all([
    isLookupId(order.sellerId)
      ? buyerOrdersRepository.findSellersByIds([order.sellerId])
      : Promise.resolve([] as BuyerOrderSellerDocument[]),
    buyerOrdersRepository.findLatestPaymentForOrder(order._id),
  ]);

  return serializeOrderDetail(order, listing, sellers[0], payment);
}

export async function getBuyerOrders(
  userId: string,
): Promise<BuyerOrderSummary[]> {
  const identity = getBuyerIdentity(userId);
  const orders = await buyerOrdersRepository.findOrdersByBuyer(
    identity.candidates,
  );
  return populateOrders(orders);
}

export async function getBuyerOrder(
  userId: string,
  orderId: string,
): Promise<BuyerOrderDetail> {
  const identity = getBuyerIdentity(userId);
  const objectId = parseOrderId(orderId);
  const { order, listing } = await getOrderContext(identity, objectId);
  return loadOrderDetail(order, listing);
}

export async function confirmBuyerOrderDelivery(
  userId: string,
  orderId: string,
): Promise<BuyerOrderDetail> {
  const identity = getBuyerIdentity(userId);
  const objectId = parseOrderId(orderId);
  const { order, listing } = await getOrderContext(identity, objectId);

  const currentStatus = getOrderStatus(order);
  const currentPaymentStatus = getPaymentStatus(order);

  if (currentPaymentStatus !== "paid") {
    throw new BuyerOrdersError(
      409,
      "Only paid orders can be confirmed as delivered.",
    );
  }
  if (currentStatus === "delivered") {
    throw new BuyerOrdersError(409, "Order has already been delivered.");
  }
  if (currentStatus === "cancelled") {
    throw new BuyerOrdersError(
      409,
      "Cancelled orders cannot be confirmed as delivered.",
    );
  }
  if (currentStatus !== "shipped") {
    throw new BuyerOrdersError(
      409,
      "Only shipped orders can be confirmed as delivered.",
    );
  }

  const updated = await buyerOrdersRepository.markOrderDelivered(
    objectId,
    identity.candidates,
    new Date(),
  );
  if (!updated) {
    throw new BuyerOrdersError(
      409,
      "Order could not be updated. Please refresh and try again.",
    );
  }

  return loadOrderDetail(updated, listing);
}

import { ObjectId } from "mongodb";
import { sellerDashboardRepository } from "./sellerDashboard.repository.js";
import type {
  ListingDocument,
  OrderDocument,
  SellerDashboardStatsResponse,
  SellerIdCandidate,
  SellerRecentListing,
  SellerRecentOrder,
} from "./sellerDashboard.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

export class SellerDashboardError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SellerDashboardError";
    this.status = status;
  }
}

function getSellerIdCandidates(userId: string) {
  if (!OBJECT_ID_PATTERN.test(userId)) {
    throw new SellerDashboardError(400, "Invalid seller id");
  }

  const objectId = new ObjectId(userId);
  const candidates: SellerIdCandidate[] = [userId, objectId];
  return { objectId, candidates };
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

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getOrderStatus(order: OrderDocument): string {
  if (typeof order.status === "string" && order.status.trim()) {
    return order.status.trim().toLowerCase();
  }
  if (typeof order.orderStatus === "string" && order.orderStatus.trim()) {
    return order.orderStatus.trim().toLowerCase();
  }
  return "pending";
}

function getPaymentStatus(order: OrderDocument): string {
  if (typeof order.paymentStatus === "string" && order.paymentStatus.trim()) {
    return order.paymentStatus.trim().toLowerCase();
  }
  return "unpaid";
}

function getListingImages(listing: ListingDocument | undefined): string[] {
  if (!listing || !Array.isArray(listing.images)) return [];
  return listing.images.filter(
    (image): image is string => typeof image === "string" && image.length > 0,
  );
}

function serializeListing(listing: ListingDocument): SellerRecentListing {
  const images = getListingImages(listing);
  return {
    _id: listing._id.toHexString(),
    title: listing.title?.trim() || "Untitled listing",
    image: images[0] ?? null,
    price: toNumber(listing.price),
    status: listing.status || "pending",
    views: Math.max(0, Math.trunc(toNumber(listing.views))),
    createdAt: toIsoString(listing.createdAt),
  };
}

async function populateOrders(
  orders: OrderDocument[],
): Promise<SellerRecentOrder[]> {
  if (!orders.length) return [];

  const listingIds = orders
    .map((order) => order.listingId)
    .filter(
      (id): id is string | ObjectId =>
        typeof id === "string" || id instanceof ObjectId,
    );
  const buyerIds = orders
    .map((order) => order.buyerId)
    .filter(
      (id): id is string | ObjectId =>
        typeof id === "string" || id instanceof ObjectId,
    );

  const [listings, buyers] = await Promise.all([
    sellerDashboardRepository.findListingsByIds(listingIds),
    sellerDashboardRepository.findBuyersByIds(buyerIds),
  ]);

  const listingsById = new Map(
    listings.map((listing) => [listing._id.toHexString(), listing]),
  );
  const buyersById = new Map(
    buyers.map((buyer) => [String(buyer._id), buyer]),
  );

  return orders.map((order) => {
    const listing = listingsById.get(normalizeId(order.listingId));
    const buyer = buyersById.get(normalizeId(order.buyerId));
    const images = getListingImages(listing);
    const snapshot = order.listingSnapshot;
    const snapshotImage =
      typeof snapshot?.image === "string" && snapshot.image.trim()
        ? snapshot.image.trim()
        : null;

    return {
      _id: order._id.toHexString(),
      orderNumber:
        typeof order.orderNumber === "string" && order.orderNumber.trim()
          ? order.orderNumber.trim()
          : null,
      listingId: normalizeId(order.listingId) || null,
      productTitle:
        snapshot?.title?.trim() ||
        listing?.title?.trim() ||
        "Listing unavailable",
      productImage: snapshotImage ?? images[0] ?? null,
      buyerName:
        buyer?.name?.trim() || buyer?.email?.trim() || "Unknown buyer",
      amount: toNumber(order.amount),
      paymentStatus: getPaymentStatus(order),
      orderStatus: getOrderStatus(order),
      createdAt: toIsoString(order.createdAt),
    };
  });
}

export async function getSellerDashboardStats(
  userId: string,
): Promise<SellerDashboardStatsResponse> {
  const { candidates } = getSellerIdCandidates(userId);

  const [listingStats, orderStats, recentListings, recentPaidOrders] =
    await Promise.all([
      sellerDashboardRepository.getListingStats(candidates),
      sellerDashboardRepository.getOrderStats(candidates),
      sellerDashboardRepository.findRecentListings(candidates, 5),
      sellerDashboardRepository.findRecentPaidOrders(candidates, 4),
    ]);

  const recentSales = await populateOrders(recentPaidOrders);

  return {
    stats: {
      totalListings: listingStats.totalListings,
      activeListings: listingStats.activeListings,
      pendingListings: listingStats.pendingListings,
      soldListings: listingStats.soldListings,
      totalOrdersReceived: orderStats.totalOrdersReceived,
      totalSalesRevenue: orderStats.totalSalesRevenue,
      pendingShipments: orderStats.pendingShipments,
    },
    salesSummary: {
      totalRevenue: orderStats.totalSalesRevenue,
      completedSales: orderStats.completedSales,
      pendingPayments: orderStats.pendingPayments,
      pendingPaymentsAmount: orderStats.pendingPaymentsAmount,
      recentActivity: recentSales.map((sale) => ({
        _id: sale._id,
        productTitle: sale.productTitle,
        buyerName: sale.buyerName,
        amount: sale.amount,
        orderStatus: sale.orderStatus,
        createdAt: sale.createdAt,
      })),
    },
    recentListings: recentListings.map(serializeListing),
  };
}

export async function getSellerRecentOrders(
  userId: string,
): Promise<SellerRecentOrder[]> {
  const { candidates } = getSellerIdCandidates(userId);
  const orders = await sellerDashboardRepository.findRecentOrders(
    candidates,
    5,
  );
  return populateOrders(orders);
}

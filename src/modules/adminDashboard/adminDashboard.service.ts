import { adminDashboardRepository } from "./adminDashboard.repository.js";
import type {
  AdminDashboardStatsResponse,
  AdminRecentOrder,
  AdminRecentSellerApplication,
  MonthlyListingTrend,
  MonthlyOrderTrend,
} from "./adminDashboard.types.js";

const DEFAULT_TREND_MONTHS = 6;
const MAX_TREND_MONTHS = 24;
const DEFAULT_RECENT_LIMIT = 5;
const MAX_RECENT_LIMIT = 20;

export class AdminDashboardError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminDashboardError";
    this.status = status;
  }
}

function normalizeMonths(value: unknown): number {
  if (value === undefined || value === null || value === "") {
    return DEFAULT_TREND_MONTHS;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new AdminDashboardError(400, "Invalid months parameter");
  }

  return Math.min(
    MAX_TREND_MONTHS,
    Math.max(1, Math.trunc(parsed)),
  );
}

function normalizeLimit(value: unknown): number {
  if (value === undefined || value === null || value === "") {
    return DEFAULT_RECENT_LIMIT;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new AdminDashboardError(400, "Invalid limit parameter");
  }

  return Math.min(MAX_RECENT_LIMIT, Math.max(1, Math.trunc(parsed)));
}

function buildMonthBuckets(months: number) {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const startDate = new Date(Date.UTC(year, month - (months - 1), 1));

  const buckets = Array.from({ length: months }, (_, index) => {
    const date = new Date(Date.UTC(year, month - (months - 1 - index), 1));
    const key = `${date.getUTCFullYear()}-${String(
      date.getUTCMonth() + 1,
    ).padStart(2, "0")}`;
    const label = date.toLocaleString("en-US", {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    return { key, label };
  });

  return { buckets, startDate };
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

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeId(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value);
}

export async function getAdminDashboardStats(
  monthsInput?: unknown,
): Promise<AdminDashboardStatsResponse> {
  const months = normalizeMonths(monthsInput);
  const { buckets, startDate } = buildMonthBuckets(months);

  const [
    userStats,
    listingStats,
    orderStats,
    listingCounts,
    orderCounts,
  ] = await Promise.all([
    adminDashboardRepository.getUserStats(),
    adminDashboardRepository.getListingStats(),
    adminDashboardRepository.getOrderStats(),
    adminDashboardRepository.getMonthlyListingCounts(startDate),
    adminDashboardRepository.getMonthlyOrderCounts(startDate),
  ]);

  const listingCountsByMonth = new Map(
    listingCounts.map((entry) => [entry._id, entry.count]),
  );
  const orderCountsByMonth = new Map(
    orderCounts.map((entry) => [entry._id, entry]),
  );

  const listingTrends: MonthlyListingTrend[] = buckets.map(
    ({ key, label }) => ({
      month: key,
      label,
      listings: listingCountsByMonth.get(key) ?? 0,
    }),
  );

  const orderTrends: MonthlyOrderTrend[] = buckets.map(({ key, label }) => {
    const entry = orderCountsByMonth.get(key);
    return {
      month: key,
      label,
      orders: entry?.orders ?? 0,
      revenue: entry?.revenue ?? 0,
    };
  });

  return {
    stats: {
      totalUsers: userStats.totalUsers,
      totalSellers: userStats.totalSellers,
      totalListings: listingStats.total,
      totalOrders: orderStats.totalOrders,
      totalRevenue: orderStats.totalRevenue,
    },
    listingTrends,
    orderTrends,
  };
}

export async function getAdminRecentOrders(
  limitInput?: unknown,
): Promise<AdminRecentOrder[]> {
  const limit = normalizeLimit(limitInput);
  const orders = await adminDashboardRepository.getRecentOrders(limit);

  return orders.map((order) => {
    const snapshotTitle = normalizeText(order.snapshotTitle);
    const listingTitle = normalizeText(order.listingTitle);
    const snapshotImage = normalizeText(order.snapshotImage);
    const listingImage =
      Array.isArray(order.listingImages) &&
      typeof order.listingImages[0] === "string"
        ? order.listingImages[0].trim()
        : "";
    const buyerName = normalizeText(order.buyerName);
    const buyerEmail = normalizeText(order.buyerEmail);

    return {
      _id: order._id.toHexString(),
      orderNumber: normalizeText(order.orderNumber) || null,
      listingId: normalizeId(order.listingId) || null,
      productTitle:
        snapshotTitle || listingTitle || "Listing unavailable",
      productImage: snapshotImage || listingImage || null,
      buyerName: buyerName || buyerEmail || "Unknown buyer",
      buyerEmail: buyerEmail || null,
      amount: toNumber(order.amount),
      paymentStatus:
        normalizeText(order.effectivePaymentStatus).toLowerCase() || "unpaid",
      orderStatus:
        normalizeText(order.effectiveStatus).toLowerCase() || "pending",
      createdAt: toIsoString(order.createdAt),
    };
  });
}

export async function getAdminRecentSellerApplications(
  limitInput?: unknown,
): Promise<AdminRecentSellerApplication[]> {
  const limit = normalizeLimit(limitInput);
  const applications =
    await adminDashboardRepository.getRecentSellerApplications(limit);

  return applications.map((application) => {
    const applicantName = normalizeText(application.applicantName);
    const applicantEmail = normalizeText(application.applicantEmail);

    return {
      _id: application._id.toHexString(),
      userId: normalizeId(application.userId),
      businessName:
        normalizeText(application.businessName) || "Untitled business",
      applicantName:
        applicantName || applicantEmail || "Unknown applicant",
      applicantEmail,
      logo: normalizeText(application.logo) || null,
      status: normalizeText(application.status).toLowerCase() || "pending",
      createdAt: toIsoString(application.createdAt),
    };
  });
}

import type { ObjectId } from "mongodb";

export type AdminDashboardStats = {
  totalUsers: number;
  totalSellers: number;
  totalListings: number;
  totalOrders: number;
  totalRevenue: number;
};

export type MonthlyListingTrend = {
  month: string;
  label: string;
  listings: number;
};

export type MonthlyOrderTrend = {
  month: string;
  label: string;
  orders: number;
  revenue: number;
};

export type AdminDashboardStatsResponse = {
  stats: AdminDashboardStats;
  listingTrends: MonthlyListingTrend[];
  orderTrends: MonthlyOrderTrend[];
};

export type AdminRecentOrder = {
  _id: string;
  orderNumber: string | null;
  listingId: string | null;
  productTitle: string;
  productImage: string | null;
  buyerName: string;
  buyerEmail: string | null;
  amount: number;
  paymentStatus: string;
  orderStatus: string;
  createdAt: string;
};

export type AdminRecentSellerApplication = {
  _id: string;
  userId: string;
  businessName: string;
  applicantName: string;
  applicantEmail: string;
  logo: string | null;
  status: string;
  createdAt: string;
};

export type UserStatsAggregate = {
  totalUsers: number;
  totalSellers: number;
};

export type CountAggregate = {
  total: number;
};

export type OrderStatsAggregate = {
  totalOrders: number;
  totalRevenue: number;
};

export type MonthlyCountAggregate = {
  _id: string;
  count: number;
};

export type MonthlyOrderAggregate = {
  _id: string;
  orders: number;
  revenue: number;
};

export type RecentOrderAggregate = {
  _id: ObjectId;
  orderNumber?: string | null;
  listingId?: ObjectId | string | null;
  amount?: number | string;
  createdAt?: Date | string;
  snapshotTitle?: string | null;
  snapshotImage?: string | null;
  listingTitle?: string | null;
  listingImages?: string[] | null;
  buyerName?: string | null;
  buyerEmail?: string | null;
  effectiveStatus?: string | null;
  effectivePaymentStatus?: string | null;
};

export type RecentSellerApplicationAggregate = {
  _id: ObjectId;
  userId?: ObjectId | string | null;
  businessName?: string | null;
  logo?: string | null;
  status?: string | null;
  createdAt?: Date | string;
  applicantName?: string | null;
  applicantEmail?: string | null;
};

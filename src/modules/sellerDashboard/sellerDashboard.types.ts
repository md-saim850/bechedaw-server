import type { ObjectId } from "mongodb";

export type SellerIdCandidate = string | ObjectId;

export type ListingDocument = {
  _id: ObjectId;
  title?: string;
  images?: string[];
  price?: number;
  status?: string;
  views?: number;
  isActive?: boolean;
  sellerId?: SellerIdCandidate;
  createdAt?: Date | string;
  updatedAt?: Date | string;
};

export type OrderDocument = {
  _id: ObjectId;
  buyerId?: SellerIdCandidate;
  sellerId?: SellerIdCandidate;
  listingId?: SellerIdCandidate;
  orderNumber?: string;
  amount?: number;
  status?: string;
  orderStatus?: string;
  paymentStatus?: string;
  listingSnapshot?: {
    title?: string;
    image?: string | null;
    price?: number;
    categoryId?: string;
    condition?: string;
    location?: string;
  };
  createdAt?: Date | string;
  updatedAt?: Date | string;
  paidAt?: Date | string;
};

export type BuyerDocument = {
  _id: ObjectId | string;
  name?: string;
  email?: string;
};

export type ListingStatsAggregate = {
  totalListings: number;
  activeListings: number;
  pendingListings: number;
  soldListings: number;
};

export type OrderStatsAggregate = {
  totalOrdersReceived: number;
  totalSalesRevenue: number;
  pendingShipments: number;
  completedSales: number;
  pendingPayments: number;
  pendingPaymentsAmount: number;
};

export type SellerRecentOrder = {
  _id: string;
  orderNumber: string | null;
  listingId: string | null;
  productTitle: string;
  productImage: string | null;
  buyerName: string;
  amount: number;
  paymentStatus: string;
  orderStatus: string;
  createdAt: string;
};

export type SellerRecentListing = {
  _id: string;
  title: string;
  image: string | null;
  price: number;
  status: string;
  views: number;
  createdAt: string;
};

export type SellerRecentSaleActivity = {
  _id: string;
  productTitle: string;
  buyerName: string;
  amount: number;
  orderStatus: string;
  createdAt: string;
};

export type SellerSalesSummary = {
  totalRevenue: number;
  completedSales: number;
  pendingPayments: number;
  pendingPaymentsAmount: number;
  recentActivity: SellerRecentSaleActivity[];
};

export type SellerDashboardStats = {
  totalListings: number;
  activeListings: number;
  pendingListings: number;
  soldListings: number;
  totalOrdersReceived: number;
  totalSalesRevenue: number;
  pendingShipments: number;
};

export type SellerDashboardStatsResponse = {
  stats: SellerDashboardStats;
  salesSummary: SellerSalesSummary;
  recentListings: SellerRecentListing[];
};

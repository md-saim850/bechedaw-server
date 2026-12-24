import type { ObjectId } from "mongodb";

export type AdminUserAddress = {
  division: string;
  district: string;
  area: string;
  fullAddress: string;
};

export type AdminUserDocument = {
  _id: ObjectId;
  name?: string;
  email?: string;
  image?: string;
  phone?: string;
  address?: string | Partial<AdminUserAddress> | null;
  role?: string;
  sellerStatus?: string;
  isBanned?: boolean;
  emailVerified?: boolean;
  createdAt?: Date | string;
  updatedAt?: Date | string;
};

export type AdminUser = {
  _id: string;
  name: string;
  email: string;
  image: string | null;
  phone: string;
  role: string;
  sellerStatus: string;
  isBanned: boolean;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
};

export type AdminUserDetail = AdminUser & {
  address: AdminUserAddress;
  stats: {
    totalOrders: number;
    totalSpent: number;
  };
};

export type AdminUsersMeta = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
};

export type AdminUserOrderAggregate = {
  _id: ObjectId;
  orderNumber?: string | null;
  listingId?: ObjectId | string | null;
  amount?: number | string;
  createdAt?: Date | string;
  snapshotTitle?: string | null;
  snapshotImage?: string | null;
  listingTitle?: string | null;
  listingImages?: string[] | null;
  effectiveStatus?: string | null;
  effectivePaymentStatus?: string | null;
};

export type AdminUserOrder = {
  _id: string;
  orderNumber: string | null;
  listingId: string | null;
  productTitle: string;
  productImage: string | null;
  amount: number;
  paymentStatus: string;
  orderStatus: string;
  createdAt: string;
};

export type AdminUserOrderStatsAggregate = {
  totalOrders: number;
  totalSpent: number;
};

export type AdminUserUpdateFields = {
  role?: string;
  sellerStatus?: string;
  isBanned?: boolean;
  updatedAt?: Date;
};

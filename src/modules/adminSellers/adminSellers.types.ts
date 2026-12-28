import type { ObjectId } from "mongodb";

export type AdminSellerStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "suspended"
  | "none";

export type AdminSellerApplicationStatus = "pending" | "approved" | "rejected";

export type AdminSellerUserDocument = {
  _id: ObjectId;
  name?: string;
  email?: string;
  image?: string | null;
  phone?: string;
  role?: string;
  sellerStatus?: string;
  isBanned?: boolean;
  emailVerified?: boolean;
  createdAt?: Date | string;
  updatedAt?: Date | string;
};

export type AdminSellerApplicationDocument = {
  _id: ObjectId;
  userId: ObjectId;
  businessName?: string;
  description?: string;
  address?: string;
  phone?: string;
  logo?: string;
  documentUrl?: string;
  status?: string;
  rejectionReason?: string | null;
  approvedAt?: Date | string | null;
  approvedBy?: ObjectId | string | null;
  rejectedAt?: Date | string | null;
  rejectedBy?: ObjectId | string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
};

export type AdminSellerListDocument = AdminSellerUserDocument & {
  resolvedSellerStatus?: string;
  application?: AdminSellerApplicationDocument | null;
};

export type AdminSeller = {
  _id: string;
  name: string;
  email: string;
  image: string | null;
  phone: string;
  role: string;
  sellerStatus: AdminSellerStatus;
  isBanned: boolean;
  emailVerified: boolean;
  businessName: string;
  logo: string | null;
  hasApplication: boolean;
  applicationId: string | null;
  applicationStatus: AdminSellerApplicationStatus | null;
  rejectionReason: string | null;
  hasDocument: boolean;
  appliedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminSellerApplication = {
  _id: string;
  userId: string;
  businessName: string;
  description: string;
  address: string;
  phone: string;
  logo: string | null;
  documentUrl: string;
  status: AdminSellerApplicationStatus;
  rejectionReason: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  rejectedAt: string | null;
  rejectedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminSellerStats = {
  totalListings: number;
  activeListings: number;
  pendingListings: number;
  soldListings: number;
  totalOrders: number;
  totalSales: number;
  totalRevenue: number;
  pendingShipments: number;
};

export type AdminSellerDetail = AdminSeller & {
  application: AdminSellerApplication | null;
  stats: AdminSellerStats;
};

export type AdminSellersMeta = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
};

export type AdminSellerUpdateFields = {
  sellerStatus?: string;
  isBanned?: boolean;
  updatedAt?: Date;
};

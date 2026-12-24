import type { ObjectId } from "mongodb";
import type {
  ListingDocument,
  SellerListingStatus,
} from "../sellerListings/sellerListing.types.js";

export type AdminListingStatus = SellerListingStatus;

export type AdminListingSort =
  | "newest"
  | "oldest"
  | "price-asc"
  | "price-desc";

export type AdminListingDocument = ListingDocument & {
  previousStatus?: string;
};

export type AdminListingUserDocument = {
  _id: ObjectId;
  name?: string;
  email?: string;
  phone?: string;
  image?: string | null;
};

export type AdminListingApplicationDocument = {
  userId?: ObjectId | string;
  businessName?: string;
};

export type AdminListingAggregateDocument = AdminListingDocument & {
  _effectiveStatus?: string;
  seller?: AdminListingUserDocument | null;
  application?: AdminListingApplicationDocument | null;
  ordersCount?: number;
};

export type AdminListingSeller = {
  _id: string;
  name: string;
  email: string;
  phone: string;
  image: string | null;
  businessName: string;
};

export interface AdminListing {
  _id: string;
  title: string;
  image: string | null;
  images: string[];
  price: number;
  categoryId: string;
  condition: string;
  location: string;
  status: AdminListingStatus;
  views: number;
  isFeatured: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  ordersCount: number;
  hasOrders: boolean;
  sellerId: string;
  seller: AdminListingSeller;
}

export interface AdminListingDetail extends AdminListing {
  description: string;
  rejectionReason: string | null;
}

export interface AdminListingsMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  categories: string[];
}

export interface RemoveAdminListingResult {
  _id: string;
  deleted: true;
  softDeleted: true;
  hasOrders: boolean;
  ordersPreserved: number;
}

export type AdminListingUpdateFields = {
  status?: string;
  rejectionReason?: string | null;
  isActive?: boolean;
  isFeatured?: boolean;
  isDeleted?: boolean;
  deletedAt?: Date;
  previousStatus?: string;
  updatedAt?: Date;
};

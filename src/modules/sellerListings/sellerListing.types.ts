import type { ObjectId } from "mongodb";

export type SellerIdCandidate = string | ObjectId;

export type SellerListingStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "active"
  | "sold"
  | "reserved";

export type SellerListingSort =
  | "newest"
  | "oldest"
  | "price-asc"
  | "price-desc";

export interface ListingDocument {
  _id: ObjectId;
  sellerId?: SellerIdCandidate;
  title?: string;
  description?: string;
  images?: string[];
  price?: number;
  categoryId?: string;
  condition?: string;
  location?: string;
  status?: string;
  views?: number;
  isFeatured?: boolean;
  isActive?: boolean;
  isDeleted?: boolean;
  deletedAt?: Date | string;
  rejectionReason?: string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  ordersCount?: number;
}

export type SellerListingCondition =
  | "new"
  | "like-new"
  | "used"
  | "refurbished";

export interface CreateSellerListingInput {
  title: string;
  description: string;
  categoryId: string;
  condition: SellerListingCondition;
  price: number;
  location: string;
  images: string[];
}

export type UpdateSellerListingInput = Partial<CreateSellerListingInput>;

export interface ListingCategoryOption {
  value: string;
  label: string;
  slug?: string;
}

export interface SellerListingSummary {
  _id: string;
  title: string;
  image: string | null;
  images: string[];
  price: number;
  categoryId: string;
  condition: string;
  location: string;
  status: SellerListingStatus;
  views: number;
  createdAt: string;
  updatedAt: string;
  ordersCount: number;
  hasOrders: boolean;
  isActive: boolean;
}

export interface SellerListingDetail extends SellerListingSummary {
  description: string;
  rejectionReason: string | null;
  isEditLocked: boolean;
}

export interface SellerListingsMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  categories: string[];
}

export interface SellerListingsResult {
  items: SellerListingSummary[];
  meta: SellerListingsMeta;
}

export interface DeleteSellerListingResult {
  _id: string;
  deleted: true;
  softDeleted: true;
  hasOrders: boolean;
  ordersPreserved: number;
}

export interface SellerListingQuery {
  search?: string;
  status?: string;
  categoryId?: string;
  sort: Record<string, 1 | -1>;
  page: number;
  limit: number;
}

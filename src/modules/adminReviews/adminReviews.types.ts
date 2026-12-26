import type { ObjectId } from "mongodb";
import type {
  ReviewDocument,
  ReviewListingDocument,
  ReviewOrderDocument,
} from "../reviews/review.repository.js";

export type AdminReviewStatus = "approved" | "removed";

export interface AdminReviewUserDocument {
  _id?: ObjectId | string;
  name?: string;
  email?: string;
  phone?: string;
  image?: string;
  profileImage?: string;
  role?: string;
}

export interface AdminReviewSellerApplicationDocument {
  _id?: ObjectId;
  userId?: string | ObjectId;
  businessName?: string;
}

export interface AdminReviewListingDocument
  extends ReviewListingDocument {
  sellerId?: string | ObjectId;
}

export interface AdminReviewAggregateDocument extends ReviewDocument {
  _effectiveSellerId?: string | ObjectId | null;
  reviewer?: AdminReviewUserDocument | null;
  seller?: AdminReviewUserDocument | null;
  application?: AdminReviewSellerApplicationDocument | null;
  listing?: AdminReviewListingDocument | null;
  order?: ReviewOrderDocument | null;
}

export interface AdminReviewUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  image: string | null;
}

export interface AdminReviewSeller extends AdminReviewUser {
  businessName: string;
}

export interface AdminReviewListing {
  _id: string;
  title: string;
  images: string[];
  image: string | null;
  price: number | null;
  condition: string | null;
  location: string | null;
  status: string | null;
}

export interface AdminReviewOrder {
  _id: string;
  orderNumber: string | null;
  status: string;
  paymentStatus: string;
  amount: number | null;
  createdAt: string | null;
}

export interface AdminReview {
  _id: string;
  rating: number;
  comment: string;
  status: AdminReviewStatus;
  createdAt: string;
  updatedAt: string;
  userId: string;
  orderId: string;
  listingId: string | null;
  sellerId: string;
  reviewer: AdminReviewUser;
  seller: AdminReviewSeller;
  listing: AdminReviewListing | null;
  order: AdminReviewOrder | null;
  removed: boolean;
  removedAt: string | null;
  removedBy: string | null;
  removalReason: string | null;
  previousStatus: string | null;
}

export interface AdminReviewDetail extends AdminReview {}

export interface AdminReviewsQuery {
  search?: string;
  rating?: number;
  sort: Record<string, 1 | -1>;
  page: number;
  limit: number;
}

export interface AdminReviewsMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface RemoveAdminReviewResult {
  _id: string;
  deleted: true;
  softDeleted: true;
  status: "removed";
  reviewPreserved: true;
  orderId: string;
  orderPreserved: true;
  removedAt: string;
  removedBy: string;
  removalReason: string | null;
  review: AdminReviewDetail;
}

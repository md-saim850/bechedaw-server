import type { ObjectId } from "mongodb";

export type SellerPurchasesUserId = string | ObjectId;

export type SellerPurchaseOrderStatus =
  | "pending"
  | "confirmed"
  | "processing"
  | "shipped"
  | "delivered"
  | "cancelled";

export type SellerPurchasePaymentStatus =
  | "unpaid"
  | "pending"
  | "paid"
  | "failed"
  | "refunded";

export type SellerPurchaseSortKey = "newest" | "oldest";

export interface SellerPurchaseListingSnapshot {
  title?: string;
  image?: string | null;
  price?: number;
  categoryId?: string;
  condition?: string;
  location?: string;
}

export interface SellerPurchaseOrderDocument {
  _id: ObjectId;
  orderNumber?: string;
  buyerId?: SellerPurchasesUserId;
  sellerId?: SellerPurchasesUserId;
  listingId?: SellerPurchasesUserId;
  amount?: number;
  quantity?: number;
  status?: string;
  orderStatus?: string;
  paymentStatus?: string;
  shippingAddress?: string;
  stripeSessionId?: string;
  listingSnapshot?: SellerPurchaseListingSnapshot;
  paidAt?: Date | string;
  shippedAt?: Date | string;
  deliveredAt?: Date | string;
  cancelledAt?: Date | string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface SellerPurchaseListingDocument {
  _id: ObjectId;
  sellerId?: SellerPurchasesUserId;
  title?: string;
  description?: string;
  images?: string[];
  price?: number;
  categoryId?: string;
  condition?: string;
  location?: string;
  status?: string;
  isDeleted?: boolean;
}

export interface SellerPurchaseUserAddress {
  division?: string;
  district?: string;
  area?: string;
  fullAddress?: string;
}

export interface SellerPurchaseUserDocument {
  _id: ObjectId | string;
  name?: string;
  email?: string;
  phone?: string;
  image?: string | null;
  profileImage?: string | null;
  address?: string | SellerPurchaseUserAddress;
}

export interface SellerPurchasePaymentDocument {
  _id?: ObjectId;
  orderId?: ObjectId | string;
  stripeSessionId?: string;
  transactionId?: string;
  amount?: number;
  paymentMethod?: string;
  /** @deprecated Legacy field for documents created before paymentMethod existed. */
  method?: string;
  status?: string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface SellerPurchasesQuery {
  search?: string;
  paymentStatus?: SellerPurchasePaymentStatus;
  orderStatus?: SellerPurchaseOrderStatus;
  dateFrom?: Date;
  dateTo?: Date;
  sort: Record<string, 1 | -1>;
  page: number;
  limit: number;
}

export interface SellerPurchasesMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface SellerPurchase {
  _id: string;
  orderNumber: string | null;
  listingId: string | null;
  productTitle: string;
  productImage: string | null;
  sellerId: string | null;
  sellerName: string;
  amount: number;
  paymentStatus: string;
  orderStatus: string;
  createdAt: string;
  paidAt: string | null;
}

export interface SellerPurchaseTimelineItem {
  status: string;
  label: string;
  description: string;
  date: string | null;
  completed: boolean;
}

export interface SellerPurchaseSeller {
  id: string;
  name: string;
  email: string;
  phone: string;
  image: string | null;
  location: string;
}

export interface SellerPurchaseBuyer {
  id: string;
  name: string;
  email: string;
  phone: string;
  image: string | null;
}

export interface SellerPurchaseProduct {
  listingId: string | null;
  title: string;
  image: string | null;
  price: number;
  condition: string;
  categoryId: string;
  location: string;
  quantity: number;
}

export interface SellerPurchasePaymentInfo {
  status: string;
  method: string | null;
  transactionId: string | null;
  amount: number;
  paidAt: string | null;
}

export interface SellerPurchaseDetail extends SellerPurchase {
  updatedAt: string;
  seller: SellerPurchaseSeller;
  buyer: SellerPurchaseBuyer;
  product: SellerPurchaseProduct;
  shippingAddress: string;
  payment: SellerPurchasePaymentInfo;
  timeline: SellerPurchaseTimelineItem[];
}

export interface SellerPurchasesListResult {
  items: SellerPurchase[];
  meta: SellerPurchasesMeta;
}

import type { ObjectId } from "mongodb";

export type SellerSalesSellerId = string | ObjectId;

export type SellerSalesOrderStatus =
  | "pending"
  | "confirmed"
  | "processing"
  | "shipped"
  | "delivered"
  | "cancelled";

export type SellerSalesPaymentStatus =
  | "unpaid"
  | "pending"
  | "paid"
  | "failed"
  | "refunded";

export type SellerSalesUpdatableStatus = "shipped";

export type SellerSalesSortKey = "newest" | "oldest";

export interface SellerSalesListingSnapshot {
  title?: string;
  image?: string | null;
  price?: number;
  categoryId?: string;
  condition?: string;
  location?: string;
}

export interface SellerSalesOrderDocument {
  _id: ObjectId;
  orderNumber?: string;
  buyerId?: SellerSalesSellerId;
  sellerId?: SellerSalesSellerId;
  listingId?: SellerSalesSellerId;
  amount?: number;
  quantity?: number;
  status?: string;
  orderStatus?: string;
  paymentStatus?: string;
  shippingAddress?: string;
  stripeSessionId?: string;
  carrier?: string;
  trackingNumber?: string;
  listingSnapshot?: SellerSalesListingSnapshot;
  paidAt?: Date | string;
  shippedAt?: Date | string;
  deliveredAt?: Date | string;
  cancelledAt?: Date | string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface SellerSalesListingDocument {
  _id: ObjectId;
  sellerId?: SellerSalesSellerId;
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

export interface SellerSalesBuyerDocument {
  _id: ObjectId | string;
  name?: string;
  email?: string;
  phone?: string;
  image?: string | null;
  profileImage?: string | null;
}

export interface SellerSalesPaymentDocument {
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

export interface SellerSalesQuery {
  search?: string;
  paymentStatus?: SellerSalesPaymentStatus;
  orderStatus?: SellerSalesOrderStatus;
  dateFrom?: Date;
  dateTo?: Date;
  sort: Record<string, 1 | -1>;
  page: number;
  limit: number;
}

export interface SellerSalesMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface SellerSalesOrder {
  _id: string;
  orderNumber: string | null;
  listingId: string | null;
  productTitle: string;
  productImage: string | null;
  buyerName: string;
  buyerPhone: string;
  amount: number;
  paymentStatus: string;
  orderStatus: string;
  createdAt: string;
  paidAt: string | null;
  allowedNextStatuses: SellerSalesUpdatableStatus[];
}

export interface SellerSalesTimelineItem {
  status: string;
  label: string;
  description: string;
  date: string | null;
  completed: boolean;
}

export interface SellerSalesBuyer {
  id: string;
  name: string;
  email: string;
  phone: string;
  image: string | null;
}

export interface SellerSalesProductSnapshot {
  listingId: string | null;
  title: string;
  image: string | null;
  price: number;
  condition: string;
  categoryId: string;
  location: string;
  quantity: number;
}

export interface SellerSalesPaymentInfo {
  status: string;
  method: string | null;
  transactionId: string | null;
  amount: number;
  paidAt: string | null;
}

export interface SellerSalesOrderDetail extends SellerSalesOrder {
  updatedAt: string;
  shippedAt: string | null;
  deliveredAt: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  buyer: SellerSalesBuyer;
  product: SellerSalesProductSnapshot;
  shippingAddress: string;
  payment: SellerSalesPaymentInfo;
  timeline: SellerSalesTimelineItem[];
}

export interface SellerSalesListResult {
  items: SellerSalesOrder[];
  meta: SellerSalesMeta;
}

import type { ObjectId } from "mongodb";

export type SellerPaymentStatus =
  | "unpaid"
  | "pending"
  | "paid"
  | "failed"
  | "refunded";

export type SellerPaymentSortKey = "newest" | "oldest";

export interface SellerPaymentsUserId {
  toString(): string;
}

export interface SellerPaymentDocument {
  _id: ObjectId;
  orderId?: ObjectId | string;
  transactionId?: string;
  buyerId?: ObjectId | string;
  sellerId?: ObjectId | string;
  amount?: number | string;
  currency?: string;
  paymentMethod?: string;
  /** @deprecated Legacy field kept for documents created before paymentMethod existed. */
  method?: string;
  status?: string;
  gatewayResponse?: unknown;
  stripeSessionId?: string;
  paidAt?: Date | string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface SellerPaymentOrderDocument {
  _id: ObjectId;
  orderNumber?: string;
  buyerId?: ObjectId | string;
  sellerId?: ObjectId | string;
  listingId?: ObjectId | string;
  amount?: number;
  currency?: string;
  status?: string;
  orderStatus?: string;
  paymentStatus?: string;
  listingSnapshot?: {
    title?: string;
    image?: string | null;
  };
  paidAt?: Date | string;
  createdAt?: Date | string;
}

export interface SellerPaymentListingDocument {
  _id: ObjectId;
  title?: string;
  images?: string[];
}

export interface SellerPaymentUserDocument {
  _id?: ObjectId | string;
  name?: string;
  email?: string;
}

export interface SellerPaymentAggregateDocument {
  _id: ObjectId;
  transactionId?: string;
  orderId?: ObjectId | string;
  amount?: number | string;
  currency?: string;
  paymentMethod?: string;
  /** @deprecated Legacy field kept for documents created before paymentMethod existed. */
  method?: string;
  paymentStatus?: string;
  paymentDate?: Date | string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  order?: SellerPaymentOrderDocument | null;
  buyer?: SellerPaymentUserDocument | null;
  listing?: SellerPaymentListingDocument | null;
}

export interface SellerPaymentsQuery {
  search?: string;
  paymentStatus?: SellerPaymentStatus;
  dateFrom?: Date;
  dateTo?: Date;
  sort: Record<string, 1 | -1>;
  page: number;
  limit: number;
}

export interface SellerPaymentBuyer {
  id: string;
  name: string;
  email: string;
}

export interface SellerPayment {
  id: string;
  transactionId: string;
  orderId: string | null;
  orderNumber: string | null;
  productTitle: string;
  productImage: string | null;
  buyer: SellerPaymentBuyer;
  amount: number;
  currency: string;
  paymentMethod: string;
  paymentStatus: string;
  paymentDate: string | null;
  createdAt: string | null;
}

export interface SellerPaymentsMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface SellerPaymentsListResult {
  items: SellerPayment[];
  meta: SellerPaymentsMeta;
}

import type { ObjectId } from "mongodb";
import type {
  SellerPurchaseListingSnapshot,
  SellerPurchasesUserId,
} from "../sellerPurchases/sellerPurchases.types.js";

export type AdminTransactionStatus =
  | "unpaid"
  | "pending"
  | "paid"
  | "failed"
  | "refunded";

export type AdminTransactionSortKey = "newest" | "oldest";

/**
 * Raw payment record shape. Sensitive gateway fields are intentionally never
 * projected or serialized by the admin transactions module.
 */
export interface AdminTransactionPaymentDocument {
  _id: ObjectId;
  orderId?: SellerPurchasesUserId;
  transactionId?: string;
  amount?: number;
  paymentMethod?: string;
  /** @deprecated Legacy field for documents created before paymentMethod existed. */
  method?: string;
  status?: string;
  gatewayResponse?: unknown;
  stripeSessionId?: string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface AdminTransactionOrderDocument {
  _id: ObjectId;
  orderNumber?: string;
  buyerId?: SellerPurchasesUserId;
  sellerId?: SellerPurchasesUserId;
  listingId?: SellerPurchasesUserId;
  amount?: number;
  status?: string;
  orderStatus?: string;
  paymentStatus?: string;
  listingSnapshot?: SellerPurchaseListingSnapshot;
  createdAt?: Date | string;
  paidAt?: Date | string;
}

export interface AdminTransactionUserDocument {
  _id?: ObjectId | string;
  name?: string;
  email?: string;
}

export interface AdminTransactionSellerApplicationDocument {
  _id?: ObjectId;
  userId?: SellerPurchasesUserId;
  businessName?: string;
}

/**
 * Projected aggregate document. Only non-sensitive fields are selected from
 * the payments collection.
 */
export interface AdminTransactionAggregateDocument {
  _id: ObjectId;
  transactionId?: string;
  orderId?: SellerPurchasesUserId;
  amount?: number | string;
  paymentMethod?: string;
  /** @deprecated Legacy field for documents created before paymentMethod existed. */
  method?: string;
  paymentStatus?: string;
  transactionDate?: Date | string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  order?: AdminTransactionOrderDocument | null;
  buyer?: AdminTransactionUserDocument | null;
  seller?: AdminTransactionUserDocument | null;
  application?: AdminTransactionSellerApplicationDocument | null;
}

export interface AdminTransactionStatsAggregate {
  _id?: null;
  totalTransactions?: number;
  paidTransactions?: number;
  pendingTransactions?: number;
  refundedTransactions?: number;
  failedTransactions?: number;
  collectedRevenue?: number;
}

export interface AdminTransactionsQuery {
  search?: string;
  paymentStatus?: AdminTransactionStatus;
  dateFrom?: Date;
  dateTo?: Date;
  sort: Record<string, 1 | -1>;
  page: number;
  limit: number;
}

export interface AdminTransactionStats {
  totalTransactions: number;
  paidTransactions: number;
  pendingTransactions: number;
  refundedTransactions: number;
  failedTransactions: number;
  collectedRevenue: number;
}

export interface AdminTransactionsMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  stats: AdminTransactionStats;
}

export interface AdminTransactionParty {
  id: string;
  name: string;
  email: string;
}

export interface AdminTransactionSeller extends AdminTransactionParty {
  businessName: string;
}

export interface AdminTransaction {
  _id: string;
  transactionId: string;
  orderId: string | null;
  orderNumber: string | null;
  productTitle: string;
  buyer: AdminTransactionParty;
  seller: AdminTransactionSeller;
  amount: number;
  paymentMethod: string;
  paymentStatus: string;
  transactionDate: string;
}

export interface AdminTransactionDetail extends AdminTransaction {
  updatedAt: string;
  orderStatus: string | null;
  orderPaymentStatus: string | null;
  orderCreatedAt: string | null;
  orderPaidAt: string | null;
}

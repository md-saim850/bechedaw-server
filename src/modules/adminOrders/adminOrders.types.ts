import type { ObjectId } from "mongodb";
import type {
  SellerPurchaseListingDocument,
  SellerPurchaseListingSnapshot,
  SellerPurchaseOrderDocument,
  SellerPurchaseOrderStatus,
  SellerPurchasePaymentDocument,
  SellerPurchasePaymentStatus,
  SellerPurchaseUserAddress,
  SellerPurchaseUserDocument,
  SellerPurchasesUserId,
} from "../sellerPurchases/sellerPurchases.types.js";
import type { PaymentRefundHistoryItem } from "../payments/payment.types.js";

export type AdminOrderStatus = SellerPurchaseOrderStatus;
export type AdminPaymentStatus = SellerPurchasePaymentStatus;
export type AdminOrderUserId = SellerPurchasesUserId;
export type AdminOrderSortKey = "newest" | "oldest";
export type AdminRefundStatus =
  | "none"
  | "requested"
  | "processing"
  | "partial"
  | "processed"
  | "failed"
  | "rejected";

export type AdminOrderListingSnapshot = SellerPurchaseListingSnapshot;
export type AdminOrderListingDocument = SellerPurchaseListingDocument;
export type AdminOrderUserDocument = SellerPurchaseUserDocument;
export type AdminOrderUserAddress = SellerPurchaseUserAddress;

export interface AdminOrderDocument extends SellerPurchaseOrderDocument {
  stripeRefundId?: string;
  refundRequested?: boolean;
  refundStatus?: string;
  refundRequestedAt?: Date | string;
  refundReason?: string;
  refundAmount?: number;
  refundedAt?: Date | string;
  refundedBy?: string;
  refundFailureReason?: string;
  refundAttempt?: number;
}

export interface AdminOrderPaymentDocument extends SellerPurchasePaymentDocument {
  gatewayResponse?: unknown;
  stripePaymentIntentId?: string | null;
  stripeRefundId?: string | null;
  refundStatus?: string;
  refundRequestedAt?: Date | string;
  refundReason?: string;
  refundAmount?: number;
  refundedAt?: Date | string;
  refundedBy?: string;
  refundFailureReason?: string;
}

export interface AdminOrderSellerApplicationDocument {
  _id?: ObjectId;
  userId?: AdminOrderUserId;
  businessName?: string;
  status?: string;
}

export interface AdminOrderAggregateDocument extends AdminOrderDocument {
  _effectiveOrderStatus?: string;
  _effectivePaymentStatus?: string;
  buyer?: AdminOrderUserDocument | null;
  seller?: AdminOrderUserDocument | null;
  application?: AdminOrderSellerApplicationDocument | null;
  listing?: AdminOrderListingDocument | null;
  payment?: AdminOrderPaymentDocument | null;
}

export interface AdminOrdersQuery {
  search?: string;
  orderStatus?: AdminOrderStatus;
  paymentStatus?: AdminPaymentStatus;
  dateFrom?: Date;
  dateTo?: Date;
  sort: Record<string, 1 | -1>;
  page: number;
  limit: number;
}

export interface AdminOrdersMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface AdminOrderUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  image: string | null;
  address: string;
}

export interface AdminOrderSeller extends AdminOrderUser {
  businessName: string;
}

export interface AdminOrderRefundInfo {
  status: AdminRefundStatus;
  requested: boolean;
  requestedAt: string | null;
  reason: string | null;
  amount: number | null;
  remainingAmount: number | null;
  refundedAt: string | null;
  refundedBy: string | null;
  stripeRefundId: string | null;
  failureReason: string | null;
  eligible: boolean;
  ineligibleReason: string | null;
}

export interface AdminOrder {
  _id: string;
  orderNumber: string | null;
  listingId: string | null;
  productTitle: string;
  productImage: string | null;
  buyerId: string;
  sellerId: string;
  buyer: AdminOrderUser;
  seller: AdminOrderSeller;
  amount: number;
  quantity: number;
  paymentStatus: string;
  orderStatus: string;
  createdAt: string;
  paidAt: string | null;
  refund: AdminOrderRefundInfo;
}

export interface AdminOrderProduct {
  listingId: string | null;
  title: string;
  image: string | null;
  price: number;
  condition: string;
  categoryId: string;
  location: string;
  quantity: number;
}

export interface AdminOrderPaymentInfo {
  status: string;
  method: string | null;
  transactionId: string | null;
  amount: number;
  paidAt: string | null;
  stripeSessionId: string | null;
}

export interface AdminOrderTimelineItem {
  status: string;
  label: string;
  description: string;
  date: string | null;
  completed: boolean;
}

export interface AdminOrderDetail extends AdminOrder {
  updatedAt: string;
  shippedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  product: AdminOrderProduct;
  shippingAddress: string;
  payment: AdminOrderPaymentInfo;
  timeline: AdminOrderTimelineItem[];
  refundHistory: PaymentRefundHistoryItem[];
}

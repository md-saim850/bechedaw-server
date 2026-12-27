import type { ObjectId } from "mongodb";

export type PaymentStatus = "pending" | "paid" | "failed" | "refunded";

export type PaymentUserId = string | ObjectId;

export interface PaymentListingSnapshot {
  title?: string;
  image?: string | null;
  price?: number;
  categoryId?: string;
  condition?: string;
  location?: string;
}

export interface PaymentOrderDocument {
  _id: ObjectId;
  orderNumber?: string;
  buyerId?: PaymentUserId;
  sellerId?: PaymentUserId;
  listingId?: PaymentUserId;
  amount?: number;
  quantity?: number;
  currency?: string;
  status?: string;
  orderStatus?: string;
  paymentStatus?: string;
  shippingAddress?: string;
  stripeSessionId?: string;
  stripePaymentIntentId?: string;
  stripeRefundId?: string;
  checkoutLockUntil?: Date | string;
  paymentAttempt?: number;
  paymentFailureReason?: string;
  listingSnapshot?: PaymentListingSnapshot;
  paidAt?: Date | string;
  cancelledAt?: Date | string;
  refundRequested?: boolean;
  refundStatus?: string;
  refundRequestedAt?: Date | string;
  refundReason?: string;
  refundAmount?: number;
  refundedAt?: Date | string;
  refundedBy?: string;
  refundFailureReason?: string;
  refundAttempt?: number;
  refundHistory?: PaymentRefundHistoryItem[];
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface PaymentListingDocument {
  _id: ObjectId;
  sellerId?: PaymentUserId;
  title?: string;
  description?: string;
  images?: string[];
  price?: number;
  categoryId?: string;
  condition?: string;
  location?: string;
  status?: string;
  isDeleted?: boolean;
  reservedAt?: Date | string;
  reservedBy?: string;
  updatedAt?: Date | string;
}

export interface PaymentDocument {
  _id?: ObjectId;
  orderId: ObjectId | string;
  buyerId?: PaymentUserId;
  sellerId?: PaymentUserId;
  listingId?: ObjectId | string | null;
  stripeSessionId?: string | null;
  stripePaymentIntentId?: string | null;
  stripeRefundId?: string | null;
  checkoutUrl?: string | null;
  transactionId: string;
  amount: number;
  currency: string;
  paymentMethod: string;
  /** @deprecated Legacy field kept for documents created before paymentMethod existed. */
  method?: string;
  status: PaymentStatus;
  failureReason?: string | null;
  refundStatus?: string;
  refundRequestedAt?: Date | string;
  refundReason?: string;
  refundAmount: number;
  refundedAt?: Date | string | null;
  refundedBy?: string;
  refundFailureReason?: string;
  refundAttempt?: number;
  refundHistory?: PaymentRefundHistoryItem[];
  paidAt?: Date | string | null;
  failedAt?: Date | string | null;
  gatewayResponse?: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaymentRecordView {
  id: string;
  transactionId: string;
  orderId: string;
  buyerId: string | null;
  sellerId: string | null;
  listingId: string | null;
  amount: number;
  currency: string;
  paymentMethod: string;
  stripeSessionId: string | null;
  stripePaymentIntentId: string | null;
  status: PaymentStatus;
  paidAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  failureReason: string | null;
}

export interface PaymentRecordListResult {
  items: PaymentRecordView[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface OrderPaymentListResult {
  items: PaymentRecordView[];
  orderId: string;
  orderNumber: string | null;
  total: number;
}

export type PaymentRefundStatus =
  | "pending"
  | "succeeded"
  | "failed"
  | "canceled";

export interface PaymentRefundDocument {
  _id?: ObjectId;
  orderId: ObjectId;
  paymentId?: ObjectId | null;
  paymentIntentId: string;
  transactionId?: string | null;
  amount: number;
  amountCents: number;
  currency: string;
  status: PaymentRefundStatus;
  stripeRefundId?: string | null;
  stripeStatus?: string | null;
  idempotencyKey: string;
  reason: string;
  initiatedBy: string;
  attempt: number;
  active: boolean;
  failureReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
  processedAt?: Date | null;
}

export interface PaymentRefundHistoryItem {
  id: string;
  orderId: string;
  paymentId: string | null;
  paymentIntentId: string;
  transactionId: string | null;
  stripeRefundId: string | null;
  amount: number;
  amountCents: number;
  currency: string;
  status: PaymentRefundStatus;
  stripeStatus: string | null;
  reason: string;
  initiatedBy: string;
  attempt: number;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
  processedAt: string | null;
}

export interface RefundActionInput {
  reason: string;
  /**
   * Optional requested refund amount in major currency units. This value is
   * validated against the persisted order, payment and Stripe payment intent;
   * it is never treated as an authoritative amount.
   */
  amount?: number;
}

export type PaymentHistorySort = "newest" | "oldest";

export interface PaymentHistoryQuery {
  orderId?: string;
  buyerId?: string;
  sellerId?: string;
  status?: PaymentStatus;
  dateFrom?: Date | string;
  dateTo?: Date | string;
  page?: number;
  limit?: number;
  sort?: PaymentHistorySort;
}

export interface PaymentHistoryResult {
  items: PaymentDocument[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface CreatePaymentRecordInput {
  orderId: ObjectId | string;
  buyerId?: string;
  sellerId?: string;
  listingId?: ObjectId | string | null;
  transactionId?: string;
  stripeSessionId?: string | null;
  stripePaymentIntentId?: string | null;
  amount: number;
  currency?: string;
  paymentMethod?: string;
  status?: PaymentStatus;
  refundAmount?: number;
  paidAt?: Date | string | null;
  refundedAt?: Date | string | null;
  checkoutUrl?: string | null;
  gatewayResponse?: Record<string, unknown> | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface StripeWebhookEventDocument {
  _id: string;
  type: string;
  status: "processing" | "completed" | "failed";
  attempts: number;
  errorMessage?: string | null;
  createdAt: Date;
  updatedAt: Date;
  processedAt?: Date | null;
}

export interface CreateCheckoutInput {
  orderId?: string;
  listingId?: string;
  shippingAddress?: string;
}

export type PaymentResultStatus =
  | PaymentStatus
  | "unpaid";

export interface PaymentStatusQuery {
  orderId?: string;
  sessionId?: string;
}

export interface PaymentStatusResult {
  orderId: string;
  orderNumber: string | null;
  sessionId: string | null;
  status: PaymentResultStatus;
  verified: boolean;
  pendingVerification: boolean;
  transactionId: string | null;
  amount: number | null;
  currency: string;
  orderStatus: string;
  paidAt: string | null;
  createdAt: string | null;
  failureReason: string | null;
}

export interface CheckoutSessionResult {
  url: string;
  orderId: string;
  sessionId: string;
  amount: number;
  currency: string;
  reused: boolean;
}

export interface PaymentUserAddressDocument {
  division?: string;
  district?: string;
  area?: string;
  fullAddress?: string;
}

export interface PaymentUserDocument {
  _id: ObjectId | string;
  name?: string;
  email?: string;
  phone?: string;
  image?: string | null;
  profileImage?: string | null;
  address?: string | PaymentUserAddressDocument | null;
  isVerified?: boolean;
  sellerStatus?: string;
}

export interface CheckoutOrderProduct {
  listingId: string | null;
  title: string;
  description: string;
  image: string | null;
  price: number;
  condition: string;
  categoryId: string;
  location: string;
  quantity: number;
}

export interface CheckoutOrderSeller {
  id: string;
  name: string;
  image: string | null;
  phone: string | null;
  location: string;
  isVerified: boolean;
}

export interface CheckoutOrderSummary {
  orderId: string;
  orderNumber: string | null;
  orderStatus: string;
  paymentStatus: string;
  canPay: boolean;
  unavailableReason: string | null;
  product: CheckoutOrderProduct;
  seller: CheckoutOrderSeller;
  shippingAddress: string;
  amount: number;
  currency: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface PaymentWebhookResult {
  received: true;
  duplicate: boolean;
  processed: boolean;
}

export type PaymentHistorySortOption = "newest" | "oldest";

export interface BuyerPaymentProduct {
  listingId: string | null;
  title: string;
  image: string | null;
  quantity: number;
}

export interface BuyerPaymentHistoryQuery {
  search?: string;
  status?: PaymentStatus | "all";
  page?: number;
  limit?: number;
  sort?: PaymentHistorySortOption;
}

export interface BuyerPaymentHistoryItem {
  id: string;
  transactionId: string;
  orderId: string;
  orderNumber: string | null;
  product: BuyerPaymentProduct;
  amount: number;
  currency: string;
  paymentMethod: string;
  status: PaymentStatus;
  paymentDate: string | null;
  createdAt: string | null;
}

export interface BuyerPaymentDetail extends BuyerPaymentHistoryItem {
  updatedAt: string | null;
  paidAt: string | null;
  sessionId: string | null;
  paymentIntentId: string | null;
  refundId: string | null;
  refundAmount: number;
  refundStatus: string | null;
  refundReason: string | null;
  refundedAt: string | null;
  failureReason: string | null;
  orderStatus: string | null;
  orderPaymentStatus: string | null;
  shippingAddress: string | null;
}

export interface BuyerPaymentHistoryResult {
  items: BuyerPaymentHistoryItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface BuyerPaymentJoinedDocument extends PaymentDocument {
  order?: PaymentOrderDocument | null;
  listing?: PaymentListingDocument | null;
}

export interface PaymentCheckoutSession {
  orderId: ObjectId;
  buyerId: string;
  amount: number;
  currency: string;
  listingId: string | null;
  productName: string;
  productDescription: string;
}

export interface NewPaymentOrder {
  buyerId: string;
  sellerId: string;
  listingId: ObjectId | string;
  amount: number;
  quantity: number;
  currency: string;
  status: string;
  paymentStatus: string;
  shippingAddress: string;
  listingSnapshot: PaymentListingSnapshot;
  createdAt: Date;
  updatedAt: Date;
}

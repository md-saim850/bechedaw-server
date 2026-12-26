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
  buyerId?: string;
  sellerId?: string;
  listingId?: ObjectId | string | null;
  stripeSessionId?: string | null;
  stripePaymentIntentId?: string | null;
  stripeRefundId?: string | null;
  checkoutUrl?: string | null;
  transactionId: string;
  amount: number;
  currency?: string;
  method: string;
  status: PaymentStatus;
  failureReason?: string | null;
  refundStatus?: string;
  refundRequestedAt?: Date | string;
  refundReason?: string;
  refundAmount?: number;
  refundedAt?: Date | string;
  refundedBy?: string;
  refundFailureReason?: string;
  paidAt?: Date | string | null;
  failedAt?: Date | string | null;
  gatewayResponse?: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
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

export interface CheckoutSessionResult {
  url: string;
  orderId: string;
  sessionId: string;
  amount: number;
  currency: string;
  reused: boolean;
}

export interface PaymentWebhookResult {
  received: true;
  duplicate: boolean;
  processed: boolean;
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

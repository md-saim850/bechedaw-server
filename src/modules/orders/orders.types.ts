import type { ObjectId } from "mongodb";

export type BuyerOrderUserId = string | ObjectId;

export interface BuyerOrderListingSnapshot {
  title?: string;
  image?: string | null;
  price?: number;
  categoryId?: string;
  condition?: string;
  location?: string;
}

export interface BuyerOrderDocument {
  _id: ObjectId;
  orderNumber?: string;
  buyerId?: BuyerOrderUserId;
  sellerId?: BuyerOrderUserId;
  listingId?: BuyerOrderUserId;
  amount?: number;
  quantity?: number;
  currency?: string;
  status?: string;
  orderStatus?: string;
  paymentStatus?: string;
  shippingAddress?: string;
  stripeSessionId?: string;
  stripePaymentIntentId?: string;
  listingSnapshot?: BuyerOrderListingSnapshot;
  carrier?: string;
  trackingNumber?: string;
  paidAt?: Date | string;
  shippedAt?: Date | string;
  deliveredAt?: Date | string;
  cancelledAt?: Date | string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface BuyerOrderListingDocument {
  _id: ObjectId;
  sellerId?: BuyerOrderUserId;
  title?: string;
  images?: string[];
  price?: number;
  categoryId?: string;
  condition?: string;
  location?: string;
  status?: string;
  isDeleted?: boolean;
}

export interface BuyerOrderUserAddress {
  division?: string;
  district?: string;
  area?: string;
  fullAddress?: string;
}

export interface BuyerOrderSellerDocument {
  _id: ObjectId | string;
  name?: string;
  email?: string;
  phone?: string;
  image?: string | null;
  profileImage?: string | null;
  address?: string | BuyerOrderUserAddress | null;
  sellerStatus?: string;
  isVerified?: boolean;
}

export interface BuyerOrderPaymentDocument {
  _id?: ObjectId;
  orderId?: ObjectId | string;
  stripeSessionId?: string;
  transactionId?: string;
  amount?: number;
  paymentMethod?: string;
  /** @deprecated Legacy field for documents created before paymentMethod existed. */
  method?: string;
  status?: string;
  paidAt?: Date | string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface BuyerOrderSummary {
  _id: string;
  orderNumber: string | null;
  listing: {
    _id: string | null;
    title: string;
    image: string | null;
  };
  quantity: number;
  totalAmount: number;
  paymentStatus: string;
  orderStatus: string;
  createdAt: string;
}

export interface BuyerOrderTimelineItem {
  status: string;
  label: string;
  description: string;
  date: string | null;
  completed: boolean;
}

export interface BuyerOrderDetail {
  _id: string;
  orderNumber: string | null;
  quantity: number;
  totalAmount: number;
  paymentStatus: string;
  orderStatus: string;
  createdAt: string;
  updatedAt: string;
  shippedAt: string | null;
  deliveredAt: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  listing: {
    _id: string | null;
    title: string;
    image: string | null;
    price: number;
    condition: string;
  };
  seller: {
    name: string;
    email: string;
    phone: string;
    image: string | null;
    location: string;
  };
  shippingAddress: string;
  payment: {
    status: string;
    method: string | null;
    transactionId: string | null;
    amount: number;
    paidAt: string | null;
  };
  timeline: BuyerOrderTimelineItem[];
}

import type { ObjectId } from "mongodb";

export type ProfileAddress = {
  division: string;
  district: string;
  area: string;
  fullAddress: string;
};

export type ProfileAddressDocument = {
  division?: string;
  district?: string;
  area?: string;
  fullAddress?: string;
};

export type UserProfileDocument = {
  _id: ObjectId;
  name?: string;
  email?: string;
  image?: string;
  phone?: string;
  address?: string | ProfileAddressDocument | null;
  role?: string;
  sellerStatus?: string;
  emailVerified?: boolean;
  isBanned?: boolean;
  createdAt?: Date | string;
  updatedAt?: Date | string;
};

export type UserProfile = {
  id: string;
  name: string;
  email: string;
  image: string;
  phone: string;
  address: ProfileAddress;
  role: string;
  sellerStatus: string;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ProfileUpdateFields = {
  name?: string;
  image?: string;
  phone?: string;
  address?: ProfileAddress;
};

export type BuyerDashboardRecentOrder = {
  _id: string;
  orderNumber: string | null;
  listing: {
    _id: string | null;
    title: string;
    image: string | null;
  };
  amount: number;
  paymentStatus: string;
  orderStatus: string;
  createdAt: string;
};

export type BuyerDashboardRecentReview = {
  _id: string;
  rating: number;
  comment: string;
  createdAt: string;
  listing: {
    _id: string | null;
    title: string;
    image: string | null;
  };
};

export type BuyerDashboardOverview = {
  totalOrders: number;
  totalAmountSpent: number;
  wishlistCount: number;
  totalReviews: number;
  recentOrders: BuyerDashboardRecentOrder[];
  recentReviews: BuyerDashboardRecentReview[];
};

import type { ObjectId } from "mongodb";

export type SellerProfileAddress = {
  division: string;
  district: string;
  area: string;
  fullAddress: string;
};

export type SellerProfileAddressDocument = {
  division?: string;
  district?: string;
  area?: string;
  fullAddress?: string;
};

export type SellerProfileUserDocument = {
  _id: ObjectId;
  name?: string;
  email?: string;
  image?: string;
  phone?: string;
  address?: string | SellerProfileAddressDocument | null;
  role?: string;
  sellerStatus?: string;
  emailVerified?: boolean;
  createdAt?: Date | string;
  updatedAt?: Date | string;
};

export type SellerProfileApplicationDocument = {
  _id?: ObjectId;
  userId: ObjectId;
  businessName?: string;
  description?: string;
  address?: string;
  phone?: string;
  logo?: string;
  documentUrl?: string;
  status?: string;
  rejectionReason?: string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
};

export type SellerProfilePersonalUpdate = {
  name?: string;
  image?: string;
  phone?: string;
  address?: SellerProfileAddress;
};

export type SellerProfileBusinessUpdate = {
  businessName?: string;
  description?: string;
  phone?: string;
  address?: string;
};

export type SellerBusinessProfile = {
  businessName: string;
  description: string;
  phone: string;
  address: string;
  logo: string;
  status: string;
  updatedAt: string;
};

export type SellerProfile = {
  id: string;
  name: string;
  email: string;
  image: string;
  phone: string;
  address: SellerProfileAddress;
  role: string;
  sellerStatus: string;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
  business: SellerBusinessProfile;
};

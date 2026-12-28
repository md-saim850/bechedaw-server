import type { ObjectId } from "mongodb";

export type SellerApplicationStatus = "pending" | "approved" | "rejected";

export type SellerApplicationDocument = {
  _id?: ObjectId;
  userId: ObjectId;
  businessName: string;
  description: string;
  address: string;
  phone: string;
  logo?: string;
  documentUrl: string;
  status: SellerApplicationStatus;
  rejectionReason?: string | null;
  approvedAt?: Date | null;
  approvedBy?: ObjectId | null;
  rejectedAt?: Date | null;
  rejectedBy?: ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
};

export type SellerApplicationRecord = {
  _id: string;
  userId: string;
  businessName: string;
  description: string;
  address: string;
  phone: string;
  logo: string;
  documentUrl: string;
  status: SellerApplicationStatus;
  rejectionReason: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  rejectedAt: string | null;
  rejectedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminSellerApplicationRecord = SellerApplicationRecord & {
  businessDescription: string;
  nidOrDocument: string;
  applicant: {
    name: string;
    email: string;
    phone: string;
  };
};

export type UploadedSellerDocument = {
  buffer: Buffer;
  mimetype: string;
  size: number;
  originalname?: string;
};

export type SellerApplicationInput = {
  businessName: string;
  description: string;
  address: string;
  phone: string;
  logo?: string;
};

export type AdminReviewInput = {
  status: "approved" | "rejected";
  rejectionReason?: string;
};

export type SellerUserDocument = {
  _id: ObjectId;
  email?: string;
  name?: string;
  phone?: string;
  role?: string;
  sellerStatus?: string;
  isBanned?: boolean;
  updatedAt?: Date;
};

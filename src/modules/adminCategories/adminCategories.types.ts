import type { ObjectId } from "mongodb";

export interface AdminCategoryDocument {
  _id: ObjectId;
  name: string;
  description: string;
  image: string | null;
  isActive: boolean;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface AdminCategory {
  _id: string;
  name: string;
  description: string;
  image: string | null;
  isActive: boolean;
  listingCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCategoriesMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface AdminCategoriesListDocument {
  items: AdminCategoryDocument[];
  total: number;
}

export type AdminCategoryUpdateFields = {
  name?: string;
  description?: string;
  image?: string | null;
  isActive?: boolean;
  updatedAt: Date;
};

export interface DeleteAdminCategoryResult {
  _id: string;
  deleted: true;
}

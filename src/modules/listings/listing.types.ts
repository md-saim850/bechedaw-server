export type PublicListingSort =
  | "newest"
  | "price-asc"
  | "price-desc"
  | "popular";

export type PublicListingCondition =
  | "new"
  | "like-new"
  | "used"
  | "refurbished";

export interface BrowseListingsQuery {
  q?: string;
  categoryId?: string;
  category?: string;
  condition?: PublicListingCondition;
  location?: string;
  minPrice?: number;
  maxPrice?: number;
  sellerId?: string;
  sort: Record<string, 1 | -1>;
  page: number;
  limit: number;
  featured: boolean;
}

export interface PublicListingsMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

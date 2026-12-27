import type {
  BrowseListingsQuery,
  PublicListingCondition,
  PublicListingSort,
} from "./listing.types.js";

export const DEFAULT_BROWSE_PAGE = 1;
export const DEFAULT_BROWSE_LIMIT = 12;
export const MAX_BROWSE_LIMIT = 40;
export const MAX_SEARCH_LENGTH = 120;
export const MAX_FILTER_LENGTH = 120;

const ALLOWED_CONDITIONS = new Set<PublicListingCondition>([
  "new",
  "like-new",
  "used",
  "refurbished",
]);

const SORT_MAP: Record<PublicListingSort, Record<string, 1 | -1>> = {
  newest: { createdAt: -1, _id: -1 },
  "price-asc": { price: 1, _id: -1 },
  "price-desc": { price: -1, _id: -1 },
  popular: { views: -1, createdAt: -1, _id: -1 },
};

export class ListingError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ListingError";
    this.status = status;
  }
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readQueryValue(value: unknown): string {
  if (Array.isArray(value)) return readQueryValue(value[0]);
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
}

function parsePositiveInteger(
  rawValue: unknown,
  fallback: number,
  fieldName: string,
  max?: number,
): number {
  const raw = readQueryValue(rawValue).trim();
  if (!raw) return fallback;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 1) {
    throw new ListingError(400, `Invalid ${fieldName} parameter`);
  }

  return max !== undefined ? Math.min(max, parsed) : parsed;
}

function parseOptionalPrice(
  rawValue: unknown,
  fieldName: string,
): number | undefined {
  const raw = readQueryValue(rawValue).trim();
  if (!raw) return undefined;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new ListingError(400, `Invalid ${fieldName} parameter`);
  }

  return parsed;
}

export function parseBrowseListingsQuery(
  rawQuery: Record<string, unknown>,
): BrowseListingsQuery {
  const q = readQueryValue(rawQuery.q).trim().slice(0, MAX_SEARCH_LENGTH);
  const categoryId = readQueryValue(rawQuery.categoryId)
    .trim()
    .slice(0, MAX_FILTER_LENGTH);
  const category = readQueryValue(rawQuery.category)
    .trim()
    .slice(0, MAX_FILTER_LENGTH);
  const location = readQueryValue(rawQuery.location)
    .trim()
    .slice(0, MAX_FILTER_LENGTH);
  const sellerId = readQueryValue(rawQuery.sellerId)
    .trim()
    .slice(0, MAX_FILTER_LENGTH);

  const rawCondition = readQueryValue(rawQuery.condition).trim().toLowerCase();
  let condition: PublicListingCondition | undefined;
  if (rawCondition && rawCondition !== "all") {
    if (!ALLOWED_CONDITIONS.has(rawCondition as PublicListingCondition)) {
      throw new ListingError(400, "Invalid condition filter");
    }
    condition = rawCondition as PublicListingCondition;
  }

  const minPrice = parseOptionalPrice(rawQuery.minPrice, "minPrice");
  const maxPrice = parseOptionalPrice(rawQuery.maxPrice, "maxPrice");
  if (
    minPrice !== undefined &&
    maxPrice !== undefined &&
    minPrice > maxPrice
  ) {
    throw new ListingError(
      400,
      "minPrice cannot be greater than maxPrice",
    );
  }

  const rawSort = readQueryValue(rawQuery.sort).trim().toLowerCase();
  const sortKey = (rawSort || "newest") as PublicListingSort;
  if (!(sortKey in SORT_MAP)) {
    throw new ListingError(400, "Invalid sort option");
  }

  const featuredRaw = readQueryValue(rawQuery.featured).trim().toLowerCase();
  const featured = featuredRaw === "true";

  const page = parsePositiveInteger(
    rawQuery.page,
    DEFAULT_BROWSE_PAGE,
    "page",
  );
  const limit = parsePositiveInteger(
    rawQuery.limit,
    DEFAULT_BROWSE_LIMIT,
    "limit",
    MAX_BROWSE_LIMIT,
  );

  return {
    ...(q ? { q } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(category ? { category } : {}),
    ...(condition ? { condition } : {}),
    ...(location ? { location } : {}),
    ...(minPrice !== undefined ? { minPrice } : {}),
    ...(maxPrice !== undefined ? { maxPrice } : {}),
    ...(sellerId ? { sellerId } : {}),
    sort: featured ? { isFeatured: -1, createdAt: -1, _id: -1 } : SORT_MAP[sortKey],
    page,
    limit,
    featured,
  };
}

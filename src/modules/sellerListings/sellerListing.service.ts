import { ObjectId } from "mongodb";
import { z } from "zod";
import { sellerListingRepository } from "./sellerListing.repository.js";
import type {
  CreateSellerListingInput,
  DeleteSellerListingResult,
  ListingCategoryOption,
  ListingDocument,
  SellerIdCandidate,
  SellerListingCondition,
  SellerListingDetail,
  SellerListingQuery,
  SellerListingsResult,
  SellerListingSort,
  SellerListingStatus,
  SellerListingSummary,
} from "./sellerListing.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const MAX_LISTING_IMAGES = 6;

const SUPPORTED_CONDITIONS = new Set<SellerListingCondition>([
  "new",
  "like-new",
  "used",
  "refurbished",
]);

const CATEGORY_CATALOG: ListingCategoryOption[] = [
  { value: "cat-electronics", label: "Electronics" },
  { value: "cat-furniture", label: "Furniture" },
  { value: "cat-vehicles", label: "Vehicles" },
  { value: "cat-books", label: "Books" },
  { value: "cat-fashion", label: "Fashion" },
  { value: "cat-home-appliances", label: "Home Appliances" },
  { value: "cat-sports", label: "Sports" },
];

const createListingSchema = z.object({
  title: z
    .string({ required_error: "Product title is required" })
    .trim()
    .min(1, "Product title is required")
    .max(120, "Product title must be 120 characters or fewer"),
  description: z
    .string({ required_error: "Description is required" })
    .trim()
    .min(1, "Description is required")
    .max(5000, "Description must be 5000 characters or fewer"),
  categoryId: z
    .string({ required_error: "Category is required" })
    .trim()
    .min(1, "Category is required")
    .max(120, "Category is invalid"),
  condition: z
    .string({ required_error: "Condition is required" })
    .trim()
    .refine(
      (value) => SUPPORTED_CONDITIONS.has(value as SellerListingCondition),
      "Please select a valid condition",
    ),
  price: z.coerce
    .number({ invalid_type_error: "Price is required" })
    .finite("Enter a valid price")
    .positive("Price must be greater than zero")
    .max(Number.MAX_SAFE_INTEGER, "Price is too large"),
  location: z
    .string({ required_error: "Location is required" })
    .trim()
    .min(1, "Location is required")
    .max(200, "Location must be 200 characters or fewer"),
  images: z
    .array(
      z
        .string()
        .trim()
        .url("Each image must be a valid URL")
        .max(1000, "Image URL is too long")
        .refine(
          (value) => /^https?:\/\//i.test(value),
          "Image URLs must start with http or https",
        ),
      { required_error: "At least one product image is required" },
    )
    .min(1, "At least one product image is required")
    .max(MAX_LISTING_IMAGES, `You can upload up to ${MAX_LISTING_IMAGES} images`),
});

const SUPPORTED_STATUSES = new Set<SellerListingStatus>([
  "pending",
  "approved",
  "rejected",
  "active",
  "sold",
  "reserved",
]);

const SORT_OPTIONS: Record<SellerListingSort, Record<string, 1 | -1>> = {
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  "price-asc": { price: 1, createdAt: -1 },
  "price-desc": { price: -1, createdAt: -1 },
};

export class SellerListingError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SellerListingError";
    this.status = status;
  }
}

function getSellerIdCandidates(userId: string) {
  if (!OBJECT_ID_PATTERN.test(userId)) {
    throw new SellerListingError(400, "Invalid seller id");
  }

  const objectId = new ObjectId(userId);
  const candidates: SellerIdCandidate[] = [userId, objectId];
  return candidates;
}

function readQueryValue(value: unknown): string {
  if (Array.isArray(value)) return readQueryValue(value[0]);
  if (typeof value === "string") return value;
  return "";
}

function parsePositiveInteger(
  value: unknown,
  fallback: number,
  max: number,
): number {
  const parsed = Number(readQueryValue(value));
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(max, Math.floor(parsed));
}

function parseListingId(id: string): ObjectId {
  if (!OBJECT_ID_PATTERN.test(id)) {
    throw new SellerListingError(400, "Invalid listing id");
  }
  return new ObjectId(id);
}

function toIsoString(value: Date | string | undefined | null): string {
  if (!value) return new Date(0).toISOString();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? new Date(0).toISOString()
    : date.toISOString();
}

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getImages(listing: ListingDocument): string[] {
  if (!Array.isArray(listing.images)) return [];
  return listing.images.filter(
    (image): image is string => typeof image === "string" && image.length > 0,
  );
}

function normalizeStatus(status: unknown): SellerListingStatus {
  if (typeof status === "string" && SUPPORTED_STATUSES.has(status as SellerListingStatus)) {
    return status as SellerListingStatus;
  }
  return "pending";
}

function serializeSummary(listing: ListingDocument): SellerListingSummary {
  const images = getImages(listing);
  const ordersCount = Math.max(0, Math.trunc(toNumber(listing.ordersCount)));

  return {
    _id: listing._id.toHexString(),
    title: listing.title?.trim() || "Untitled listing",
    image: images[0] ?? null,
    images,
    price: toNumber(listing.price),
    categoryId: listing.categoryId?.trim() || "",
    condition: listing.condition?.trim() || "",
    location: listing.location?.trim() || "",
    status: normalizeStatus(listing.status),
    views: Math.max(0, Math.trunc(toNumber(listing.views))),
    createdAt: toIsoString(listing.createdAt),
    updatedAt: toIsoString(listing.updatedAt),
    ordersCount,
    hasOrders: ordersCount > 0,
    isActive: listing.isActive !== false,
  };
}

function serializeDetail(listing: ListingDocument): SellerListingDetail {
  return {
    ...serializeSummary(listing),
    description: listing.description?.trim() || "",
    rejectionReason: listing.rejectionReason?.trim() || null,
  };
}

function parseQuery(query: Record<string, unknown>): SellerListingQuery {
  const search = readQueryValue(query.q).trim().slice(0, 120);
  const status = readQueryValue(query.status).trim().toLowerCase();
  const categoryId = readQueryValue(query.categoryId).trim().slice(0, 120);
  const sortKey = (readQueryValue(query.sort).trim() || "newest") as SellerListingSort;

  if (status && status !== "all" && !SUPPORTED_STATUSES.has(status as SellerListingStatus)) {
    throw new SellerListingError(400, "Invalid listing status");
  }

  if (!(sortKey in SORT_OPTIONS)) {
    throw new SellerListingError(400, "Invalid listing sort option");
  }

  return {
    ...(search ? { search } : {}),
    ...(status && status !== "all" ? { status } : {}),
    ...(categoryId ? { categoryId } : {}),
    sort: SORT_OPTIONS[sortKey],
    page: parsePositiveInteger(query.page, 1, 1_000_000),
    limit: parsePositiveInteger(query.limit, 10, 50),
  };
}

function formatCategoryLabel(categoryId: string): string {
  const cleaned = categoryId.replace(/^cat-/i, "");
  const label = cleaned
    .split(/[-_ ]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");

  return label || categoryId;
}

export async function getListingCategories(): Promise<ListingCategoryOption[]> {
  const categoryIds = await sellerListingRepository.findAllCategoryIds();
  const categories = new Map(
    CATEGORY_CATALOG.map((category) => [category.value, category.label]),
  );

  for (const categoryId of categoryIds) {
    if (!categories.has(categoryId)) {
      categories.set(categoryId, formatCategoryLabel(categoryId));
    }
  }

  return [...categories.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

function parseCreateInput(rawBody: unknown): CreateSellerListingInput {
  const parsed = createListingSchema.safeParse(rawBody ?? {});

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SellerListingError(400, issue?.message || "Invalid listing data");
  }

  return {
    ...parsed.data,
    condition: parsed.data.condition as SellerListingCondition,
  };
}

export async function createSellerListing(
  userId: string,
  rawBody: unknown,
): Promise<SellerListingDetail> {
  getSellerIdCandidates(userId);
  const input = parseCreateInput(rawBody);
  const now = new Date();

  const listing = await sellerListingRepository.createListing({
    sellerId: userId,
    title: input.title,
    description: input.description,
    images: input.images,
    price: input.price,
    categoryId: input.categoryId,
    condition: input.condition,
    location: input.location,
    status: "pending",
    views: 0,
    isFeatured: false,
    createdAt: now,
    updatedAt: now,
  });

  return serializeDetail({ ...listing, ordersCount: 0 });
}

export async function getSellerListings(
  userId: string,
  rawQuery: Record<string, unknown>,
): Promise<SellerListingsResult> {
  const sellerIds = getSellerIdCandidates(userId);
  const query = parseQuery(rawQuery);

  const [result, categories] = await Promise.all([
    sellerListingRepository.findListings(sellerIds, query),
    sellerListingRepository.findCategories(sellerIds),
  ]);

  const totalPages = Math.ceil(result.total / query.limit);

  return {
    items: result.items.map(serializeSummary),
    meta: {
      page: query.page,
      limit: query.limit,
      total: result.total,
      totalPages,
      hasNextPage: query.page < totalPages,
      hasPreviousPage: query.page > 1,
      categories,
    },
  };
}

export async function getSellerListing(
  userId: string,
  listingId: string,
): Promise<SellerListingDetail> {
  const sellerIds = getSellerIdCandidates(userId);
  const objectId = parseListingId(listingId);

  const listing = await sellerListingRepository.findOwnedListing(
    sellerIds,
    objectId,
  );

  if (!listing) {
    throw new SellerListingError(404, "Listing not found");
  }

  const ordersCount = await sellerListingRepository.countOrdersForListing(
    objectId,
  );

  return serializeDetail({ ...listing, ordersCount });
}

export async function deleteSellerListing(
  userId: string,
  listingId: string,
): Promise<DeleteSellerListingResult> {
  const sellerIds = getSellerIdCandidates(userId);
  const objectId = parseListingId(listingId);

  const result = await sellerListingRepository.softDeleteListing(
    sellerIds,
    objectId,
  );

  if (!result) {
    throw new SellerListingError(404, "Listing not found");
  }

  return {
    _id: objectId.toHexString(),
    deleted: true,
    softDeleted: true,
    hasOrders: result.ordersCount > 0,
    ordersPreserved: result.ordersCount,
  };
}

import { ObjectId } from "mongodb";
import { sellerListingRepository } from "./sellerListing.repository.js";
import type {
  DeleteSellerListingResult,
  ListingDocument,
  SellerIdCandidate,
  SellerListingDetail,
  SellerListingQuery,
  SellerListingsResult,
  SellerListingSort,
  SellerListingStatus,
  SellerListingSummary,
} from "./sellerListing.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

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

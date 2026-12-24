import { ObjectId } from "mongodb";
import { adminListingsRepository } from "./adminListings.repository.js";
import {
  adminListingFeatureSchema,
  adminListingReviewSchema,
} from "./adminListings.validation.js";
import type {
  AdminListing,
  AdminListingAggregateDocument,
  AdminListingDetail,
  AdminListingSeller,
  AdminListingSort,
  AdminListingsMeta,
  AdminListingStatus,
  AdminListingUpdateFields,
  RemoveAdminListingResult,
} from "./adminListings.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const MAX_SEARCH_LENGTH = 120;
const MAX_CATEGORY_LENGTH = 120;

const ALLOWED_STATUSES = new Set<AdminListingStatus>([
  "pending",
  "approved",
  "rejected",
  "active",
  "sold",
  "reserved",
]);

const ALLOWED_SORTS = new Set<AdminListingSort>([
  "newest",
  "oldest",
  "price-asc",
  "price-desc",
]);

const VISIBLE_STATUSES = new Set<AdminListingStatus>(["approved", "active"]);

export class AdminListingsError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminListingsError";
    this.status = status;
  }
}

function parseObjectId(value: string, fieldName: string): ObjectId {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new AdminListingsError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(value);
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeId(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value);
}

function toIsoString(value: Date | string | undefined | null): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeStatus(value: unknown): AdminListingStatus {
  const status = normalizeText(value).toLowerCase();
  if (ALLOWED_STATUSES.has(status as AdminListingStatus)) {
    return status as AdminListingStatus;
  }
  return "pending";
}

function isPendingRawStatus(status: unknown): boolean {
  const normalized = normalizeText(status).toLowerCase();
  return !normalized || normalized === "pending";
}

function getImages(listing: AdminListingAggregateDocument): string[] {
  if (!Array.isArray(listing.images)) return [];
  return listing.images.filter(
    (image): image is string => typeof image === "string" && image.length > 0,
  );
}

function parsePagination(query: { page?: unknown; limit?: unknown }): {
  page: number;
  limit: number;
} {
  const parseValue = (
    raw: unknown,
    fallback: number,
    min: number,
    max: number,
    name: string,
  ) => {
    if (raw === undefined || raw === null || raw === "") return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < min) {
      throw new AdminListingsError(400, `Invalid ${name} parameter`);
    }
    return Math.min(max, parsed);
  };

  return {
    page: parseValue(
      query.page,
      DEFAULT_PAGE,
      1,
      Number.MAX_SAFE_INTEGER,
      "page",
    ),
    limit: parseValue(query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT, "limit"),
  };
}

function buildMeta(
  page: number,
  limit: number,
  total: number,
  categories: string[],
): AdminListingsMeta {
  const totalPages = total > 0 ? Math.ceil(total / limit) : 0;
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: total > 0 && page < totalPages,
    hasPreviousPage: total > 0 && page > 1,
    categories,
  };
}

function serializeSeller(
  listing: AdminListingAggregateDocument,
): AdminListingSeller {
  const seller = listing.seller ?? null;
  const application = listing.application ?? null;
  const sellerName = normalizeText(seller?.name);
  const sellerEmail = normalizeText(seller?.email);
  const sellerPhone = normalizeText(seller?.phone);
  const sellerImage = normalizeText(seller?.image);
  const businessName =
    normalizeText(application?.businessName) || sellerName || "Unknown seller";
  const sellerId = normalizeId(listing.sellerId) || normalizeId(seller?._id);

  return {
    _id: normalizeId(seller?._id) || sellerId,
    name: sellerName || "Unknown seller",
    email: sellerEmail,
    phone: sellerPhone,
    image: sellerImage || null,
    businessName,
  };
}

function serializeListing(
  listing: AdminListingAggregateDocument,
): AdminListing {
  const images = getImages(listing);
  const seller = serializeSeller(listing);
  const ordersCount = Math.max(0, Math.trunc(toNumber(listing.ordersCount)));

  return {
    _id: listing._id.toHexString(),
    title: normalizeText(listing.title) || "Untitled listing",
    image: images[0] ?? null,
    images,
    price: toNumber(listing.price),
    categoryId: normalizeText(listing.categoryId),
    condition: normalizeText(listing.condition),
    location: normalizeText(listing.location),
    status: normalizeStatus(listing.status ?? listing._effectiveStatus),
    views: Math.max(0, Math.trunc(toNumber(listing.views))),
    isFeatured: Boolean(listing.isFeatured),
    isActive: listing.isActive !== false,
    createdAt: toIsoString(listing.createdAt),
    updatedAt: toIsoString(listing.updatedAt),
    ordersCount,
    hasOrders: ordersCount > 0,
    sellerId: normalizeId(listing.sellerId) || seller._id,
    seller,
  };
}

function serializeListingDetail(
  listing: AdminListingAggregateDocument,
): AdminListingDetail {
  return {
    ...serializeListing(listing),
    description: normalizeText(listing.description),
    rejectionReason: normalizeText(listing.rejectionReason) || null,
  };
}

async function getSerializedListingDetail(
  listingId: ObjectId,
): Promise<AdminListingDetail> {
  const listing =
    await adminListingsRepository.findAggregatedById(listingId);
  if (!listing) {
    throw new AdminListingsError(404, "Listing not found");
  }
  return serializeListingDetail(listing);
}

export async function listAdminListings(query: {
  q?: unknown;
  status?: unknown;
  categoryId?: unknown;
  sort?: unknown;
  page?: unknown;
  limit?: unknown;
}): Promise<{ items: AdminListing[]; meta: AdminListingsMeta }> {
  const { page, limit } = parsePagination(query);
  const search =
    typeof query.q === "string"
      ? query.q.trim().slice(0, MAX_SEARCH_LENGTH)
      : "";

  const rawStatus =
    typeof query.status === "string"
      ? query.status.trim().toLowerCase()
      : "";
  let status: string | undefined;
  if (rawStatus && rawStatus !== "all") {
    if (!ALLOWED_STATUSES.has(rawStatus as AdminListingStatus)) {
      throw new AdminListingsError(400, "Invalid listing status filter");
    }
    status = rawStatus;
  }

  const categoryId =
    typeof query.categoryId === "string"
      ? query.categoryId.trim().slice(0, MAX_CATEGORY_LENGTH)
      : "";

  const rawSort =
    typeof query.sort === "string" && query.sort.trim()
      ? query.sort.trim().toLowerCase()
      : "newest";
  if (!ALLOWED_SORTS.has(rawSort as AdminListingSort)) {
    throw new AdminListingsError(400, "Invalid listing sort option");
  }
  const sort = rawSort as AdminListingSort;

  const [result, categories] = await Promise.all([
    adminListingsRepository.findListings({
      search,
      status,
      categoryId: categoryId || undefined,
      sort,
      skip: (page - 1) * limit,
      limit,
    }),
    adminListingsRepository.findCategories(),
  ]);

  return {
    items: result.items.map(serializeListing),
    meta: buildMeta(page, limit, result.total, categories),
  };
}

export async function getAdminListingDetail(
  listingId: string,
): Promise<AdminListingDetail> {
  const objectId = parseObjectId(listingId, "listing id");
  return getSerializedListingDetail(objectId);
}

export async function reviewAdminListing(
  listingId: string,
  input: unknown,
): Promise<AdminListingDetail> {
  const parsed = adminListingReviewSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new AdminListingsError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid listing review details",
    );
  }

  const objectId = parseObjectId(listingId, "listing id");
  const listing = await adminListingsRepository.findRawById(objectId);
  if (!listing) {
    throw new AdminListingsError(404, "Listing not found");
  }
  if (!isPendingRawStatus(listing.status)) {
    throw new AdminListingsError(
      409,
      "Only pending listings can be reviewed",
    );
  }

  const approved = parsed.data.status === "approved";
  const rejectionReason = (parsed.data.rejectionReason ?? "").trim();
  if (!approved && !rejectionReason) {
    throw new AdminListingsError(400, "Rejection reason is required");
  }

  const updates: AdminListingUpdateFields = {
    status: parsed.data.status,
    rejectionReason: approved ? null : rejectionReason,
    isFeatured: false,
    isActive: approved,
    updatedAt: new Date(),
  };

  const updated = await adminListingsRepository.reviewPendingListing(
    objectId,
    updates,
  );
  if (!updated) {
    throw new AdminListingsError(
      409,
      "This listing changed while it was being reviewed. Please reload and try again.",
    );
  }

  return getSerializedListingDetail(objectId);
}

export async function featureAdminListing(
  listingId: string,
  input: unknown,
): Promise<AdminListingDetail> {
  const parsed = adminListingFeatureSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new AdminListingsError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid featured status",
    );
  }

  const objectId = parseObjectId(listingId, "listing id");
  const listing = await adminListingsRepository.findRawById(objectId);
  if (!listing) {
    throw new AdminListingsError(404, "Listing not found");
  }

  const status = normalizeStatus(listing.status);
  if (!VISIBLE_STATUSES.has(status)) {
    throw new AdminListingsError(
      400,
      "Only approved listings can be featured or unfeatured",
    );
  }

  const featured = parsed.data.featured;
  const currentlyFeatured = Boolean(listing.isFeatured);
  if (featured && listing.isActive === false) {
    throw new AdminListingsError(400, "Inactive listings cannot be featured");
  }
  if (featured && currentlyFeatured) {
    throw new AdminListingsError(409, "Listing is already featured");
  }
  if (!featured && !currentlyFeatured) {
    throw new AdminListingsError(400, "Listing is not currently featured");
  }

  const updated = await adminListingsRepository.updateListingFeature(
    objectId,
    featured,
    true,
  );
  if (!updated) {
    throw new AdminListingsError(
      409,
      "This listing changed while updating its featured status. Please reload and try again.",
    );
  }

  return getSerializedListingDetail(objectId);
}

export async function removeAdminListing(
  listingId: string,
): Promise<RemoveAdminListingResult> {
  const objectId = parseObjectId(listingId, "listing id");
  const listing = await adminListingsRepository.findRawById(objectId);
  if (!listing) {
    throw new AdminListingsError(404, "Listing not found");
  }

  const result = await adminListingsRepository.softDeleteListing(objectId);
  if (!result) {
    throw new AdminListingsError(
      409,
      "This listing changed while it was being removed. Please reload and try again.",
    );
  }

  return {
    _id: objectId.toHexString(),
    deleted: true,
    softDeleted: true,
    hasOrders: result.ordersCount > 0,
    ordersPreserved: result.ordersCount,
  };
}

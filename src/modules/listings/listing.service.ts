import { ObjectId, type Filter, type Document } from "mongodb";
import { listingRepository, type PublicSellerDocument } from "./listing.repository.js";
import { getSellerReviews } from "../reviews/review.service.js";
import { buildCategoryReferenceKeys } from "../categories/category.model.js";
import { listPublicCategories } from "../categories/category.service.js";
import type { PublicListingsMeta } from "./listing.types.js";
import {
  ListingError,
  escapeRegex,
  parseBrowseListingsQuery,
} from "./listing.validation.js";

export { ListingError };

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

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

function getSellerLocation(
  seller: PublicSellerDocument,
  fallbackLocation: string,
): string {
  const address = seller.address;
  if (typeof address === "string" && address.trim()) return address.trim();
  if (address && typeof address === "object" && !Array.isArray(address)) {
    const fullAddress = normalizeText(address.fullAddress);
    if (fullAddress) return fullAddress;
    const joined = [address.area, address.district, address.division]
      .map((part) => normalizeText(part))
      .filter(Boolean)
      .join(", ");
    if (joined) return joined;
  }
  return fallbackLocation;
}

async function serializePublicSeller(
  seller: PublicSellerDocument,
  fallbackId: string,
  listingLocation: string,
) {
  const sellerId = normalizeId(seller._id) || fallbackId;
  let rating: number | undefined;
  let reviewCount = 0;

  if (OBJECT_ID_PATTERN.test(sellerId)) {
    try {
      const reviewResult = await getSellerReviews(sellerId, {
        page: 1,
        limit: 1,
      });
      reviewCount = reviewResult.meta.total;
      if (reviewCount > 0) rating = reviewResult.meta.averageRating;
    } catch (error) {
      console.error("Unable to load seller review summary", error);
    }
  }

  const sellerStatus = normalizeText(seller.sellerStatus).toLowerCase();
  const image =
    normalizeText(seller.image) || normalizeText(seller.profileImage);

  return {
    _id: sellerId,
    name: normalizeText(seller.name) || "Bechedaw seller",
    phone: normalizeText(seller.phone),
    ...(image ? { image } : {}),
    createdAt: toIsoString(seller.createdAt),
    isVerified: seller.isVerified === true || sellerStatus === "approved",
    ...(rating !== undefined ? { rating } : {}),
    reviewCount,
    location: getSellerLocation(seller, listingLocation),
  };
}

function formatListingSummary(doc: Record<string, unknown>) {
  const categoryDoc = doc._category as
    | { _id?: ObjectId | string; name?: string }
    | undefined;
  const sellerDoc = doc._seller as
    | { address?: PublicSellerDocument["address"] }
    | undefined;

  const listingLocation = normalizeText(doc.location);
  const resolvedLocation =
    listingLocation ||
    (sellerDoc
      ? getSellerLocation(sellerDoc as PublicSellerDocument, "")
      : "");

  const category = categoryDoc
    ? {
        _id: normalizeId(categoryDoc._id),
        name: normalizeText(categoryDoc.name) || "Uncategorized",
      }
    : null;

  return {
    _id: normalizeId(doc._id),
    title: normalizeText(doc.title) || "Untitled listing",
    description: normalizeText(doc.description),
    images: Array.isArray(doc.images) ? doc.images : [],
    price: Number.isFinite(Number(doc.price)) ? Number(doc.price) : 0,
    ...(doc.originalPrice !== undefined
      ? { originalPrice: Number(doc.originalPrice) }
      : {}),
    categoryId: normalizeId(doc.categoryId),
    ...(category ? { category } : {}),
    condition: normalizeText(doc.condition) || "used",
    location: resolvedLocation,
    status: normalizeText(doc.status) || "approved",
    isFeatured: Boolean(doc.isFeatured),
    views: Number.isFinite(Number(doc.views)) ? Number(doc.views) : 0,
    createdAt: toIsoString(doc.createdAt as Date | string | undefined),
    updatedAt: toIsoString(doc.updatedAt as Date | string | undefined),
  };
}

function buildPaginationMeta(
  page: number,
  limit: number,
  total: number,
): PublicListingsMeta {
  const totalPages = total > 0 ? Math.ceil(total / limit) : 0;
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: total > 0 && page < totalPages,
    hasPreviousPage: total > 0 && page > 1,
  };
}

function buildIdMatch(rawId: string) {
  return OBJECT_ID_PATTERN.test(rawId)
    ? { $in: [rawId, new ObjectId(rawId)] }
    : rawId;
}

function buildCategoryMatch(keys: string[]) {
  const candidates: Array<string | ObjectId> = [];
  const seen = new Set<string>();

  const add = (value: string | ObjectId) => {
    const key =
      value instanceof ObjectId
        ? `object:${value.toHexString()}`
        : `string:${value.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(value);
  };

  for (const rawKey of keys) {
    const key = rawKey.trim();
    if (!key) continue;
    const lower = key.toLowerCase();
    add(lower);
    if (OBJECT_ID_PATTERN.test(lower)) {
      add(new ObjectId(lower));
    }
  }

  if (candidates.length === 0) {
    return { $in: [] as Array<string | ObjectId> };
  }

  return { $in: candidates };
}

export async function browseListings(rawQuery: Record<string, unknown>) {
  const query = parseBrowseListingsQuery(rawQuery);
  const conditions: Filter<Document>[] = [];

  if (query.q) {
    const pattern = escapeRegex(query.q);
    conditions.push({
      $or: [
        { title: { $regex: pattern, $options: "i" } },
        { description: { $regex: pattern, $options: "i" } },
      ],
    });
  }

  if (query.categoryId) {
    const categoryDoc = await listingRepository.findCategoryByIdentifier(
      query.categoryId,
    );
    if (categoryDoc?._id) {
      const keys = new Set(
        buildCategoryReferenceKeys({
          _id: categoryDoc._id,
          name: categoryDoc.name ?? "",
          slug: categoryDoc.slug,
        }),
      );
      keys.add(query.categoryId.trim());
      conditions.push({ categoryId: buildCategoryMatch([...keys]) });
    } else {
      conditions.push({ categoryId: buildIdMatch(query.categoryId) });
    }
  } else if (query.category) {
    const categoryDoc = await listingRepository.findCategoryByIdentifier(
      query.category,
    );
    if (categoryDoc?._id) {
      const keys = new Set(
        buildCategoryReferenceKeys({
          _id: categoryDoc._id,
          name: categoryDoc.name ?? "",
          slug: categoryDoc.slug,
        }),
      );
      keys.add(query.category.trim());
      conditions.push({ categoryId: buildCategoryMatch([...keys]) });
    } else {
      return {
        items: [],
        meta: buildPaginationMeta(query.page, query.limit, 0),
      };
    }
  }

  if (query.condition) {
    conditions.push({ condition: query.condition });
  }

  if (query.location) {
    conditions.push({
      location: { $regex: escapeRegex(query.location), $options: "i" },
    });
  }

  if (query.minPrice !== undefined || query.maxPrice !== undefined) {
    conditions.push({
      price: {
        ...(query.minPrice !== undefined ? { $gte: query.minPrice } : {}),
        ...(query.maxPrice !== undefined ? { $lte: query.maxPrice } : {}),
      },
    });
  }

  if (query.sellerId) {
    conditions.push({ sellerId: buildIdMatch(query.sellerId) });
  }

  const filter: Filter<Document> =
    conditions.length > 0 ? { $and: conditions } : {};
  const skip = (query.page - 1) * query.limit;

  const [rawItems, total] = await Promise.all([
    listingRepository.findPublic(filter, query.sort, skip, query.limit),
    listingRepository.countPublic(filter),
  ]);

  return {
    items: rawItems.map((doc) =>
      formatListingSummary(doc as Record<string, unknown>),
    ),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

export async function getFeaturedListings(limitParam: unknown) {
  const parsed = Number(limitParam);
  const limit = Number.isFinite(parsed)
    ? Math.min(12, Math.max(1, Math.floor(parsed)))
    : 4;

  const rawItems = await listingRepository.findPublic(
    {},
    { isFeatured: -1, createdAt: -1, _id: -1 },
    0,
    limit,
  );

  return rawItems.map((doc) =>
    formatListingSummary(doc as Record<string, unknown>),
  );
}

export async function getPublicCategories() {
  return listPublicCategories();
}

export const browseListing = async (id: string | string[]) => {
  const listingId = Array.isArray(id) ? id[0] : id;

  if (!listingId || !OBJECT_ID_PATTERN.test(listingId)) {
    throw new ListingError(400, "Invalid listing id");
  }

  const listing = await listingRepository.findPublicById(
    new ObjectId(listingId),
  );
  if (!listing) {
    throw new ListingError(404, "Listing not found");
  }

  const sellerId = normalizeId(listing.sellerId);
  const categoryId = normalizeId(listing.categoryId);
  const listingLocation = normalizeText(listing.location);
  const currentViews = Number.isFinite(Number(listing.views))
    ? Number(listing.views)
    : 0;

  const [sellerDocument, categoryDocument, viewsIncremented] = await Promise.all([
    sellerId ? listingRepository.findPublicSellerById(sellerId) : null,
    categoryId ? listingRepository.findPublicCategoryById(categoryId) : null,
    listingRepository
      .incrementViews(listing._id)
      .then(() => true)
      .catch((error) => {
        console.error("Unable to increment listing views", error);
        return false;
      }),
  ]);

  const seller = sellerDocument
    ? await serializePublicSeller(sellerDocument, sellerId, listingLocation)
    : null;

  const category = categoryDocument
    ? {
        _id: normalizeId(categoryDocument._id),
        name: normalizeText(categoryDocument.name) || "Uncategorized",
      }
    : null;

  return {
    ...listing,
    _id: listing._id.toHexString(),
    categoryId,
    images: Array.isArray(listing.images) ? listing.images : [],
    views: viewsIncremented ? currentViews + 1 : currentViews,
    sellerId: seller ?? (sellerId || listing.sellerId),
    ...(category ? { category } : {}),
    ...(listing.createdAt !== undefined
      ? { createdAt: toIsoString(listing.createdAt) }
      : {}),
    ...(listing.updatedAt !== undefined
      ? { updatedAt: toIsoString(listing.updatedAt) }
      : {}),
  };
};

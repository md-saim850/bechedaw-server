import { ObjectId, type Filter, type Document } from "mongodb";
import { listingRepository, type PublicSellerDocument } from "./listing.repository.js";
import { getSellerReviews } from "../reviews/review.service.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

export class ListingError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ListingError";
    this.status = status;
  }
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

export async function browseListings(query: Record<string, unknown>) {
  const filter: Record<string, unknown> = {};

  if (query.q)
    filter.$or = [
      { title: { $regex: String(query.q), $options: "i" } },
      { description: { $regex: String(query.q), $options: "i" } },
    ];

  if (query.categoryId) {
    const rawCatId = String(query.categoryId);
    filter.categoryId = OBJECT_ID_PATTERN.test(rawCatId)
      ? { $in: [rawCatId, new ObjectId(rawCatId)] }
      : rawCatId;
  } else if (query.category) {
    const categoryDoc = await listingRepository.findCategoryByName(
      String(query.category),
    );
    if (categoryDoc?._id) {
      const hex = normalizeId(categoryDoc._id);
      filter.categoryId = OBJECT_ID_PATTERN.test(hex)
        ? { $in: [hex, new ObjectId(hex)] }
        : hex;
    } else {
      return { items: [], page: 1, limit: 12 };
    }
  }

  if (query.condition) filter.condition = String(query.condition);

  if (query.location)
    filter.location = { $regex: String(query.location), $options: "i" };

  const min = Number(query.minPrice),
    max = Number(query.maxPrice);

  if (Number.isFinite(min) || Number.isFinite(max))
    filter.price = {
      ...(Number.isFinite(min) ? { $gte: min } : {}),
      ...(Number.isFinite(max) ? { $lte: max } : {}),
    };

  const sortKey = String(query.sort || "newest");
  const isFeaturedQuery =
    query.featured === "true" || query.featured === true;

  const sort: Record<string, 1 | -1> = isFeaturedQuery
    ? { isFeatured: -1 as const, createdAt: -1 as const }
    : sortKey === "price-asc"
      ? { price: 1 as const }
      : sortKey === "price-desc"
        ? { price: -1 as const }
        : sortKey === "popular"
          ? { views: -1 as const }
          : { createdAt: -1 as const };

  const page = Math.max(1, Number(query.page) || 1),
    limit = Math.min(40, Math.max(1, Number(query.limit) || 12));

  const rawItems = await listingRepository.findPublic(
    filter as Filter<Document>,
    sort,
    (page - 1) * limit,
    limit,
  );

  return {
    items: rawItems.map((doc) =>
      formatListingSummary(doc as Record<string, unknown>),
    ),
    page,
    limit,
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
  const categories = await listingRepository.findPublicCategoriesWithCounts();
  return categories.map((cat) => ({
    _id: normalizeId(cat._id),
    name: normalizeText(cat.name) || "Category",
    description: normalizeText(cat.description),
    image: normalizeText(cat.image) || null,
    icon: normalizeText(cat.icon) || null,
    listingCount: Number.isFinite(Number(cat.listingCount))
      ? Number(cat.listingCount)
      : 0,
  }));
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

  const [sellerDocument, categoryDocument] = await Promise.all([
    sellerId ? listingRepository.findPublicSellerById(sellerId) : null,
    categoryId ? listingRepository.findPublicCategoryById(categoryId) : null,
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

import { ObjectId } from "mongodb";
import {
  wishlistRepository,
  type ListingDocument,
  type SellerDocument,
  type WishlistDocument,
} from "./wishlist.repository.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const AVAILABLE_STATUSES = new Set(["approved", "active"]);

export class WishlistError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "WishlistError";
    this.status = status;
  }
}

export type SellerSummary = {
  _id: string;
  name: string;
  image?: string;
  isVerified: boolean;
};

export type PopulatedListing = {
  _id: string;
  title: string;
  description?: string;
  images: string[];
  price: number;
  originalPrice?: number;
  categoryId: string;
  condition: string;
  location: string;
  status: string;
  createdAt: string;
  seller: SellerSummary | null;
};

export type PopulatedWishlistItem = {
  id: string;
  listingId: string;
  addedAt: string;
  available: boolean;
  unavailableReason: string | null;
  listing: PopulatedListing | null;
};

function parseObjectId(value: string, fieldName: string) {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new WishlistError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(value);
}

function toIsoString(value: Date | string | undefined | null): string {
  if (!value) return new Date(0).toISOString();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? new Date(0).toISOString()
    : date.toISOString();
}

function getAvailability(listing: ListingDocument | null | undefined) {
  if (!listing || listing.isDeleted === true || listing.status === "deleted") {
    return { available: false, unavailableReason: "deleted" };
  }
  if (listing.isActive === false) {
    return { available: false, unavailableReason: "inactive" };
  }
  if (AVAILABLE_STATUSES.has(listing.status)) {
    return { available: true, unavailableReason: null };
  }
  return {
    available: false,
    unavailableReason: listing.status || "unavailable",
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as Error & { code?: number }).code === 11000
  );
}

function buildSellerSummary(
  listing: ListingDocument,
  sellersById: Map<string, SellerDocument>,
): SellerSummary | null {
  if (listing.sellerId === undefined || listing.sellerId === null) return null;
  const seller = sellersById.get(String(listing.sellerId));
  if (!seller) return null;
  const summary: SellerSummary = {
    _id: String(seller._id),
    name: seller.name?.trim() || "Bechedaw Seller",
    isVerified: Boolean(seller.isVerified),
  };
  if (seller.image) summary.image = seller.image;
  return summary;
}

async function populateItems(
  documents: WishlistDocument[],
): Promise<PopulatedWishlistItem[]> {
  if (!documents.length) return [];

  const listingIds = documents.map((doc) => doc.listingId);
  const listings = await wishlistRepository.findListingsByIds(listingIds);
  const listingsById = new Map(
    listings.map((listing) => [listing._id.toHexString(), listing]),
  );

  const sellerIds = Array.from(
    new Set(
      listings
        .map((listing) =>
          listing.sellerId === undefined || listing.sellerId === null
            ? ""
            : String(listing.sellerId),
        )
        .filter(Boolean),
    ),
  );
  const sellers = await wishlistRepository.findSellersByIds(sellerIds);
  const sellersById = new Map(
    sellers.map((seller) => [String(seller._id), seller]),
  );

  return documents.map((doc) => {
    const listingId = doc.listingId.toHexString();
    const listing = listingsById.get(listingId) ?? null;
    const availability = getAvailability(listing);

    return {
      id: doc._id ? doc._id.toHexString() : listingId,
      listingId,
      addedAt: toIsoString(doc.createdAt),
      available: availability.available,
      unavailableReason: availability.unavailableReason,
      listing: listing
        ? {
            _id: listing._id.toHexString(),
            title: listing.title,
            ...(listing.description !== undefined
              ? { description: listing.description }
              : {}),
            images: Array.isArray(listing.images)
              ? listing.images.filter(
                  (image): image is string => typeof image === "string",
                )
              : [],
            price: Number(listing.price) || 0,
            ...(typeof listing.originalPrice === "number"
              ? { originalPrice: listing.originalPrice }
              : {}),
            categoryId: listing.categoryId,
            condition: listing.condition,
            location: listing.location ?? "",
            status: listing.status,
            createdAt: toIsoString(listing.createdAt),
            seller: buildSellerSummary(listing, sellersById),
          }
        : null,
    };
  });
}

export async function getWishlist(userId: string) {
  const userObjectId = parseObjectId(userId, "user id");
  const documents = await wishlistRepository.findByUser(userObjectId);
  return populateItems(documents);
}

export async function addToWishlist(userId: string, listingId: string) {
  const userObjectId = parseObjectId(userId, "user id");
  const listingObjectId = parseObjectId(listingId, "listing id");

  await wishlistRepository.ensureIndexes();

  const listing = await wishlistRepository.findListingById(listingObjectId);
  if (!listing) {
    throw new WishlistError(404, "Listing not found");
  }

  const existing = await wishlistRepository.findOne(
    userObjectId,
    listingObjectId,
  );
  if (existing) {
    throw new WishlistError(409, "This listing is already in your wishlist");
  }

  try {
    const created = await wishlistRepository.insert(
      userObjectId,
      listingObjectId,
    );
    const [item] = await populateItems([created]);
    return item;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new WishlistError(409, "This listing is already in your wishlist");
    }
    throw error;
  }
}

export async function removeFromWishlist(userId: string, listingId: string) {
  const userObjectId = parseObjectId(userId, "user id");
  const listingObjectId = parseObjectId(listingId, "listing id");

  const result = await wishlistRepository.deleteOne(
    userObjectId,
    listingObjectId,
  );
  if (result.deletedCount === 0) {
    throw new WishlistError(404, "Listing is not in your wishlist");
  }

  return { removed: true, listingId: listingObjectId.toHexString() };
}

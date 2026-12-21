import { ObjectId } from "mongodb";
import { db } from "../../config/database.js";

export type WishlistDocument = {
  _id?: ObjectId;
  userId: ObjectId;
  listingId: ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export type ListingDocument = {
  _id: ObjectId;
  title: string;
  description?: string;
  images?: string[];
  price: number;
  originalPrice?: number;
  categoryId: string;
  condition: string;
  location?: string;
  sellerId?: string | ObjectId;
  status: string;
  isActive?: boolean;
  isDeleted?: boolean;
  createdAt?: Date | string;
  updatedAt?: Date | string;
};

export type SellerDocument = {
  _id: ObjectId | string;
  name?: string;
  image?: string;
  isVerified?: boolean;
};

const wishlistCollection = () => db.collection<WishlistDocument>("wishlists");
const listingsCollection = () => db.collection<ListingDocument>("listings");
const usersCollection = () => db.collection<SellerDocument>("user");

let indexesPromise: Promise<string> | null = null;

export const wishlistRepository = {
  ensureIndexes() {
    if (!indexesPromise) {
      indexesPromise = wishlistCollection()
        .createIndex(
          { userId: 1, listingId: 1 },
          { unique: true, name: "wishlist_user_listing_unique" },
        )
        .catch((error: unknown) => {
          indexesPromise = null;
          throw error;
        });
    }
    return indexesPromise;
  },

  findByUser(userId: ObjectId) {
    return wishlistCollection()
      .find({ userId })
      .sort({ createdAt: -1 })
      .toArray();
  },

  findOne(userId: ObjectId, listingId: ObjectId) {
    return wishlistCollection().findOne({ userId, listingId });
  },

  async insert(userId: ObjectId, listingId: ObjectId) {
    const now = new Date();
    const document: WishlistDocument = {
      userId,
      listingId,
      createdAt: now,
      updatedAt: now,
    };
    const result = await wishlistCollection().insertOne(document);
    return { ...document, _id: result.insertedId };
  },

  deleteOne(userId: ObjectId, listingId: ObjectId) {
    return wishlistCollection().deleteOne({ userId, listingId });
  },

  findListingById(listingId: ObjectId) {
    return listingsCollection().findOne({
      _id: listingId,
      isDeleted: { $ne: true },
      status: { $ne: "deleted" },
    });
  },

  findListingsByIds(listingIds: ObjectId[]) {
    if (!listingIds.length) return Promise.resolve([] as ListingDocument[]);
    return listingsCollection()
      .find({ _id: { $in: listingIds } })
      .toArray();
  },

  findSellersByIds(sellerIds: string[]) {
    if (!sellerIds.length) return Promise.resolve([] as SellerDocument[]);
    const candidates: Array<string | ObjectId> = [];
    for (const id of sellerIds) {
      candidates.push(id);
      if (ObjectId.isValid(id)) candidates.push(new ObjectId(id));
    }
    return usersCollection()
      .find({ _id: { $in: candidates } })
      .toArray();
  },
};

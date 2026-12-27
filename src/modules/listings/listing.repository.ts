import { db } from "../../config/database.js";
import { ObjectId, type Document, type Filter } from "mongodb";

export type PublicListingDocument = {
  _id: ObjectId;
  sellerId?: string | ObjectId | null;
  title?: string;
  description?: string;
  images?: string[];
  price?: number;
  originalPrice?: number;
  categoryId?: string | ObjectId | null;
  condition?: string;
  location?: string;
  status?: string;
  views?: number;
  isFeatured?: boolean;
  isActive?: boolean;
  isDeleted?: boolean;
  specifications?: unknown;
  attributes?: unknown;
  createdAt?: Date | string;
  updatedAt?: Date | string;
};

export type PublicSellerDocument = {
  _id: ObjectId | string;
  name?: string;
  phone?: string;
  image?: string;
  profileImage?: string;
  address?:
    | string
    | {
        division?: string;
        district?: string;
        area?: string;
        fullAddress?: string;
      }
    | null;
  sellerStatus?: string;
  isVerified?: boolean;
  createdAt?: Date | string;
};

export type PublicCategoryDocument = {
  _id: ObjectId | string;
  name?: string;
};

const PUBLIC_LISTING_FILTER = {
  status: { $in: ["approved", "active"] },
  isDeleted: { $ne: true },
  isActive: { $ne: false },
};

const listingsCollection = () => db.collection<PublicListingDocument>("listings");
const usersCollection = () => db.collection<Document>("user");
const categoriesCollection = () => db.collection<Document>("categories");

let listingIndexesPromise: Promise<void> | null = null;

export function ensureListingIndexes(): Promise<void> {
  if (!listingIndexesPromise) {
    listingIndexesPromise = Promise.all([
      listingsCollection().createIndex(
        { status: 1, isDeleted: 1, isActive: 1, createdAt: -1, _id: -1 },
        { name: "public_listings_newest_idx" },
      ),
      listingsCollection().createIndex(
        { status: 1, isDeleted: 1, isActive: 1, price: 1, _id: -1 },
        { name: "public_listings_price_idx" },
      ),
      listingsCollection().createIndex(
        { status: 1, isDeleted: 1, isActive: 1, views: -1, createdAt: -1, _id: -1 },
        { name: "public_listings_popular_idx" },
      ),
      listingsCollection().createIndex(
        { status: 1, isDeleted: 1, isActive: 1, isFeatured: -1, createdAt: -1, _id: -1 },
        { name: "public_listings_featured_idx" },
      ),
      listingsCollection().createIndex(
        { status: 1, isDeleted: 1, isActive: 1, categoryId: 1, condition: 1, price: 1 },
        { name: "public_listings_filters_idx" },
      ),
      listingsCollection().createIndex(
        { status: 1, isDeleted: 1, isActive: 1, sellerId: 1, createdAt: -1 },
        { name: "public_listings_seller_idx" },
      ),
    ])
      .then(() => undefined)
      .catch((error) => {
        listingIndexesPromise = null;
        console.error("Failed to ensure listing indexes", error);
      });
  }
  return listingIndexesPromise;
}

function combineWithPublicFilter(filter: Filter<Document>): Filter<Document> {
  const hasCustomFilter = Object.keys(filter).length > 0;
  if (!hasCustomFilter) {
    return { ...PUBLIC_LISTING_FILTER };
  }
  return {
    $and: [PUBLIC_LISTING_FILTER, filter],
  };
}

function buildIdCandidates(id: string): Array<string | ObjectId> {
  const candidates: Array<string | ObjectId> = [];
  const seen = new Set<string>();

  const add = (value: string | ObjectId) => {
    const key =
      value instanceof ObjectId ? `object:${value.toHexString()}` : `string:${value}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(value);
  };

  if (!id) return candidates;
  add(id);
  if (ObjectId.isValid(id)) add(new ObjectId(id));
  return candidates;
}

function toObjectIdExpression(input: unknown): Document {
  return {
    $cond: [
      { $eq: [{ $type: input }, "objectId"] },
      input,
      {
        $convert: {
          input,
          to: "objectId",
          onError: null,
          onNull: null,
        },
      },
    ],
  };
}

function toStringExpression(input: unknown): Document {
  return {
    $convert: {
      input,
      to: "string",
      onError: "",
      onNull: "",
    },
  };
}

export const listingRepository = {
  async findPublic(
    filter: Filter<Document>,
    sort: Record<string, 1 | -1>,
    skip: number,
    limit: number,
  ) {
    await ensureListingIndexes();
    return db
      .collection("listings")
      .aggregate([
        { $match: combineWithPublicFilter(filter) },
        { $sort: sort },
        { $skip: skip },
        { $limit: limit },
        {
          $lookup: {
            from: "categories",
            let: { categoryId: "$categoryId" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ["$_id", toObjectIdExpression("$$categoryId")],
                  },
                },
              },
              { $project: { _id: 1, name: 1 } },
            ],
            as: "_categoryDocs",
          },
        },
        {
          $lookup: {
            from: "user",
            let: { sellerId: "$sellerId" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ["$_id", toObjectIdExpression("$$sellerId")],
                  },
                },
              },
              { $project: { _id: 1, address: 1 } },
            ],
            as: "_sellerDocs",
          },
        },
        {
          $addFields: {
            _category: { $arrayElemAt: ["$_categoryDocs", 0] },
            _seller: { $arrayElemAt: ["$_sellerDocs", 0] },
          },
        },
        {
          $project: {
            _categoryDocs: 0,
            _sellerDocs: 0,
          },
        },
      ])
      .toArray();
  },

  async countPublic(filter: Filter<Document>): Promise<number> {
    await ensureListingIndexes();
    return listingsCollection().countDocuments(
      combineWithPublicFilter(filter) as Filter<PublicListingDocument>,
    );
  },

  async incrementViews(listingId: ObjectId) {
    await listingsCollection().updateOne(
      { _id: listingId, ...PUBLIC_LISTING_FILTER },
      { $inc: { views: 1 } },
    );
  },

  findCategoryByName(name: string) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return categoriesCollection().findOne(
      { name: { $regex: `^${escaped}$`, $options: "i" } },
      { projection: { _id: 1, name: 1 } },
    );
  },

  findPublicCategoriesWithCounts() {
    return categoriesCollection()
      .aggregate([
        { $match: { isActive: { $ne: false } } },
        {
          $lookup: {
            from: "listings",
            let: { categoryIdStr: toStringExpression("$_id") },
            pipeline: [
              {
                $match: {
                  ...PUBLIC_LISTING_FILTER,
                  $expr: {
                    $eq: [
                      toStringExpression("$categoryId"),
                      "$$categoryIdStr",
                    ],
                  },
                },
              },
              { $count: "count" },
            ],
            as: "_listingStats",
          },
        },
        {
          $addFields: {
            listingCount: {
              $ifNull: [{ $arrayElemAt: ["$_listingStats.count", 0] }, 0],
            },
          },
        },
        {
          $project: {
            _id: 1,
            name: 1,
            description: 1,
            image: 1,
            icon: 1,
            listingCount: 1,
          },
        },
        { $sort: { listingCount: -1, name: 1 } },
      ])
      .toArray();
  },

  findPublicById(listingId: ObjectId) {
    return listingsCollection().findOne({
      _id: listingId,
      ...PUBLIC_LISTING_FILTER,
    });
  },

  findById(id: string) {
    const candidates = buildIdCandidates(id);
    if (!candidates.length) return Promise.resolve(null);
    return listingsCollection().findOne({
      _id: { $in: candidates },
      ...PUBLIC_LISTING_FILTER,
    } as Filter<PublicListingDocument>);
  },

  async findPublicSellerById(sellerId: string) {
    const candidates = buildIdCandidates(sellerId);
    if (!candidates.length) return null;
    const document = await usersCollection().findOne(
      { _id: { $in: candidates } } as unknown as Filter<Document>,
      {
        projection: {
          _id: 1,
          name: 1,
          phone: 1,
          image: 1,
          profileImage: 1,
          address: 1,
          sellerStatus: 1,
          isVerified: 1,
          createdAt: 1,
        },
      },
    );
    return document as PublicSellerDocument | null;
  },

  async findPublicCategoryById(categoryId: string) {
    const candidates = buildIdCandidates(categoryId);
    if (!candidates.length) return null;
    const document = await categoriesCollection().findOne(
      { _id: { $in: candidates } } as unknown as Filter<Document>,
      { projection: { _id: 1, name: 1 } },
    );
    return document as PublicCategoryDocument | null;
  },
};

import { db } from "../../config/database.js";
import { ObjectId, type Document, type Filter } from "mongodb";
import { deriveCategorySlugFromReference } from "../categories/category.model.js";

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
  slug?: string;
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
                    $or: [
                      { $eq: ["$_id", toObjectIdExpression("$$categoryId")] },
                      {
                        $eq: [
                          "$slug",
                          {
                            $toLower: {
                              $replaceAll: {
                                input: {
                                  $replaceAll: {
                                    input: {
                                      $cond: [
                                        {
                                          $eq: [
                                            { $type: "$$categoryId" },
                                            "string",
                                          ],
                                        },
                                        "$$categoryId",
                                        "",
                                      ],
                                    },
                                    find: "cat-",
                                    replacement: "",
                                  },
                                },
                                find: "_",
                                replacement: "-",
                              },
                            },
                          },
                        ],
                      },
                    ],
                  },
                },
              },
              { $project: { _id: 1, name: 1, slug: 1 } },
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

  findCategoryByIdentifier(identifier: string) {
    const value = identifier.trim();
    if (!value) return Promise.resolve(null);

    if (/^[a-f\d]{24}$/i.test(value)) {
      return categoriesCollection().findOne(
        { _id: new ObjectId(value), isActive: { $ne: false } },
        { projection: { _id: 1, name: 1, slug: 1 } },
      );
    }

    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const slug = deriveCategorySlugFromReference(value);
    const slugCandidates = [...new Set([value.toLowerCase(), slug].filter(Boolean))];

    return categoriesCollection().findOne(
      {
        isActive: { $ne: false },
        $or: [
          { slug: { $in: slugCandidates } },
          { name: { $regex: `^${escaped}$`, $options: "i" } },
        ],
      },
      { projection: { _id: 1, name: 1, slug: 1 } },
    );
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
    if (candidates.length) {
      const document = await categoriesCollection().findOne(
        { _id: { $in: candidates } } as unknown as Filter<Document>,
        { projection: { _id: 1, name: 1, slug: 1 } },
      );
      if (document) return document as PublicCategoryDocument;
    }

    const slug = deriveCategorySlugFromReference(categoryId);
    if (!slug) return null;
    const legacyDocument = await categoriesCollection().findOne(
      { slug, isActive: { $ne: false } },
      { projection: { _id: 1, name: 1, slug: 1 } },
    );
    return legacyDocument as PublicCategoryDocument | null;
  },
};

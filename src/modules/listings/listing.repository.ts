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

export const listingRepository = {
  findPublic(
    filter: Filter<Document>,
    sort: Record<string, 1 | -1>,
    skip: number,
    limit: number,
  ) {
    return db
      .collection("listings")
      .find({ ...filter, ...PUBLIC_LISTING_FILTER })
      .sort(sort)
      .skip(skip)
      .limit(limit)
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

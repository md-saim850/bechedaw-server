import { ObjectId, type Document, type Filter } from "mongodb";
import { db } from "../../config/database.js";
import type {
  ListingDocument,
  SellerIdCandidate,
  SellerListingQuery,
} from "./sellerListing.types.js";

const listingsCollection = () => db.collection<ListingDocument>("listings");
const ordersCollection = () => db.collection("orders");

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildBaseMatch(sellerIds: SellerIdCandidate[]): Filter<Document> {
  return {
    sellerId: { $in: sellerIds },
    isDeleted: { $ne: true },
    status: { $ne: "deleted" },
  };
}

function buildMatch(
  sellerIds: SellerIdCandidate[],
  query: Pick<SellerListingQuery, "search" | "status" | "categoryId">,
): Filter<Document> {
  const match = buildBaseMatch(sellerIds);

  if (query.status) {
    match.status = query.status;
  }

  if (query.categoryId) {
    match.categoryId = query.categoryId;
  }

  if (query.search) {
    match.title = { $regex: escapeRegex(query.search), $options: "i" };
  }

  return match;
}

function findOwnedListing(
  sellerIds: SellerIdCandidate[],
  listingId: ObjectId,
) {
  return listingsCollection().findOne({
    ...buildBaseMatch(sellerIds),
    _id: listingId,
  });
}

async function countOrdersForListing(listingId: ObjectId): Promise<number> {
  const [result] = await ordersCollection()
    .aggregate<{ count: number }>([
      {
        $match: {
          $expr: {
            $eq: [
              { $toString: { $ifNull: ["$listingId", ""] } },
              listingId.toHexString(),
            ],
          },
        },
      },
      { $count: "count" },
    ])
    .toArray();

  return result?.count ?? 0;
}

export const sellerListingRepository = {
  async findListings(sellerIds: SellerIdCandidate[], query: SellerListingQuery) {
    const skip = (query.page - 1) * query.limit;
    const match = buildMatch(sellerIds, query);

    const [result] = await listingsCollection()
      .aggregate<{
        items: ListingDocument[];
        total: Array<{ count: number }>;
      }>([
        { $match: match },
        { $sort: query.sort },
        {
          $facet: {
            items: [
              { $skip: skip },
              { $limit: query.limit },
              {
                $lookup: {
                  from: "orders",
                  let: { listingId: "$_id" },
                  pipeline: [
                    {
                      $match: {
                        $expr: {
                          $eq: [
                            {
                              $toString: {
                                $ifNull: ["$listingId", ""],
                              },
                            },
                            { $toString: "$$listingId" },
                          ],
                        },
                      },
                    },
                    { $count: "count" },
                  ],
                  as: "orderStats",
                },
              },
              {
                $addFields: {
                  ordersCount: {
                    $ifNull: [
                      { $arrayElemAt: ["$orderStats.count", 0] },
                      0,
                    ],
                  },
                },
              },
            ],
            total: [{ $count: "count" }],
          },
        },
      ])
      .toArray();

    return {
      items: result?.items ?? [],
      total: result?.total[0]?.count ?? 0,
    };
  },

  async findCategories(sellerIds: SellerIdCandidate[]) {
    const categories = await listingsCollection().distinct(
      "categoryId",
      buildBaseMatch(sellerIds),
    );

    return categories
      .filter(
        (category): category is string =>
          typeof category === "string" && category.trim().length > 0,
      )
      .sort((a, b) => a.localeCompare(b));
  },

  async hasConfirmedOrPaidOrders(listingId: ObjectId): Promise<boolean> {
    const [order] = await ordersCollection()
      .aggregate<{ _id: ObjectId }>([
        {
          $match: {
            $expr: {
              $eq: [
                { $toString: { $ifNull: ["$listingId", ""] } },
                listingId.toHexString(),
              ],
            },
            $or: [
              {
                status: {
                  $in: ["confirmed", "processing", "shipped", "delivered"],
                },
              },
              {
                orderStatus: {
                  $in: ["confirmed", "processing", "shipped", "delivered"],
                },
              },
              { paymentStatus: "paid" },
            ],
          },
        },
        { $limit: 1 },
        { $project: { _id: 1 } },
      ])
      .toArray();

    return Boolean(order);
  },

  findSellerAccount(userId: string) {
    if (!ObjectId.isValid(userId)) return Promise.resolve(null);
    return db
      .collection<{
        _id: ObjectId;
        role?: string;
        sellerStatus?: string;
        isBanned?: boolean;
      }>("user")
      .findOne(
        { _id: new ObjectId(userId) },
        { projection: { _id: 1, role: 1, sellerStatus: 1, isBanned: 1 } },
      );
  },

  findOwnedListing,

  countOrdersForListing,

  async createListing(listing: Omit<ListingDocument, "_id">) {
    const document: ListingDocument = { ...listing, _id: new ObjectId() };
    await listingsCollection().insertOne(document);
    return document;
  },

  async updateOwnedListing(
    sellerIds: SellerIdCandidate[],
    listingId: ObjectId,
    updates: Partial<ListingDocument>,
    expectedStatus: string | undefined,
  ) {
    const filter: Filter<Document> = {
      _id: listingId,
      sellerId: { $in: sellerIds },
      isDeleted: { $ne: true },
      status: { $ne: "deleted" },
    };

    if (expectedStatus) {
      filter.status = expectedStatus;
    } else {
      filter.$or = [{ status: { $exists: false } }, { status: null }];
    }

    return listingsCollection().findOneAndUpdate(
      filter,
      { $set: { ...updates, updatedAt: new Date() } },
      { returnDocument: "after" },
    );
  },

  async findAllCategoryIds() {
    const categories = await listingsCollection().distinct("categoryId", {
      isDeleted: { $ne: true },
      status: { $ne: "deleted" },
    });

    return categories.filter(
      (category): category is string =>
        typeof category === "string" && category.trim().length > 0,
    );
  },

  async findActiveCategoryOptions() {
    const categories = await db
      .collection<{ _id: ObjectId | string; name?: string; slug?: string }>(
        "categories",
      )
      .find(
        { isActive: { $ne: false } },
        { projection: { _id: 1, name: 1, slug: 1 } },
      )
      .sort({ name: 1 })
      .toArray();

    return categories
      .filter(
        (category) =>
          typeof category.name === "string" && category.name.trim().length > 0,
      )
      .map((category) => ({
        value:
          category._id instanceof ObjectId
            ? category._id.toHexString()
            : String(category._id),
        label: category.name!.trim(),
        ...(typeof category.slug === "string" && category.slug.trim()
          ? { slug: category.slug.trim() }
          : {}),
      }));
  },

  async softDeleteListing(
    sellerIds: SellerIdCandidate[],
    listingId: ObjectId,
  ) {
    const listing = await findOwnedListing(sellerIds, listingId);
    if (!listing) return null;

    const ordersCount = await countOrdersForListing(listing._id);
    const now = new Date();

    const result = await listingsCollection().updateOne(
      {
        _id: listing._id,
        sellerId: { $in: sellerIds },
        isDeleted: { $ne: true },
        status: { $ne: "deleted" },
      },
      {
        $set: {
          isDeleted: true,
          deletedAt: now,
          isActive: false,
          previousStatus: listing.status ?? "pending",
          status: "deleted",
          updatedAt: now,
        },
      },
    );

    if (result.modifiedCount === 0) return null;

    return { listing, ordersCount };
  },
};

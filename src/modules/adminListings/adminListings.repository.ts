import { ObjectId, type Document, type Filter } from "mongodb";
import { db } from "../../config/database.js";
import type {
  AdminListingAggregateDocument,
  AdminListingDocument,
  AdminListingSort,
  AdminListingUpdateFields,
} from "./adminListings.types.js";

const listingsCollection = () =>
  db.collection<AdminListingDocument>("listings");
const ordersCollection = () => db.collection("orders");

const SUPPORTED_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "active",
  "sold",
  "reserved",
] as const;

const SORT_OPTIONS: Record<AdminListingSort, Record<string, 1 | -1>> = {
  newest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
  "price-asc": { price: 1, _id: -1 },
  "price-desc": { price: -1, _id: -1 },
};

const EFFECTIVE_STATUS_EXPRESSION = {
  $cond: [
    { $eq: [{ $type: "$status" }, "string"] },
    { $toLower: "$status" },
    "pending",
  ],
};

function buildBaseFilter(): Filter<AdminListingDocument> {
  return {
    isDeleted: { $ne: true },
    status: { $ne: "deleted" },
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sellerObjectIdExpression(input: string) {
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

function buildSellerLookupStages(): Document[] {
  const sellerObjectId = sellerObjectIdExpression("$$sellerId");

  return [
    {
      $lookup: {
        from: "user",
        let: { sellerId: "$sellerId" },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ["$_id", sellerObjectId] },
            },
          },
          { $project: { name: 1, email: 1, phone: 1, image: 1 } },
        ],
        as: "_seller",
      },
    },
    {
      $lookup: {
        from: "sellerApplications",
        let: { sellerId: "$sellerId" },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ["$userId", sellerObjectId] },
            },
          },
          { $project: { businessName: 1 } },
        ],
        as: "_applications",
      },
    },
    {
      $addFields: {
        seller: { $arrayElemAt: ["$_seller", 0] },
        application: { $arrayElemAt: ["$_applications", 0] },
      },
    },
  ];
}

function buildOrderCountLookup(): Document {
  return {
    $lookup: {
      from: "orders",
      let: { listingId: "$_id" },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: [
                { $toString: { $ifNull: ["$listingId", ""] } },
                { $toString: "$$listingId" },
              ],
            },
          },
        },
        { $count: "count" },
      ],
      as: "orderStats",
    },
  };
}

const ADD_ORDERS_COUNT = {
  $addFields: {
    ordersCount: {
      $ifNull: [{ $arrayElemAt: ["$orderStats.count", 0] }, 0],
    },
  },
};

const LISTING_PROJECTION = {
  _id: 1,
  title: 1,
  description: 1,
  images: 1,
  price: 1,
  categoryId: 1,
  condition: 1,
  location: 1,
  status: "$_effectiveStatus",
  views: 1,
  isFeatured: 1,
  isActive: 1,
  sellerId: 1,
  rejectionReason: 1,
  createdAt: 1,
  updatedAt: 1,
  ordersCount: 1,
  seller: 1,
  application: 1,
};

function normalizeRawStatus(status: unknown): string {
  return typeof status === "string" && status.trim()
    ? status.trim().toLowerCase()
    : "pending";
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

export const adminListingsRepository = {
  async findListings(params: {
    search: string;
    status?: string;
    categoryId?: string;
    sort: AdminListingSort;
    skip: number;
    limit: number;
  }): Promise<{ items: AdminListingAggregateDocument[]; total: number }> {
    const pipeline: Document[] = [
      { $match: buildBaseFilter() },
      { $addFields: { _effectiveStatus: EFFECTIVE_STATUS_EXPRESSION } },
      {
        $match: {
          _effectiveStatus: params.status
            ? params.status
            : { $in: [...SUPPORTED_STATUSES] },
        },
      },
    ];

    if (params.categoryId) {
      pipeline.push({ $match: { categoryId: params.categoryId } });
    }

    pipeline.push(...buildSellerLookupStages());

    if (params.search) {
      const pattern = escapeRegex(params.search);
      pipeline.push({
        $match: {
          $or: [
            { title: { $regex: pattern, $options: "i" } },
            { "seller.name": { $regex: pattern, $options: "i" } },
            { "seller.email": { $regex: pattern, $options: "i" } },
            { "seller.phone": { $regex: pattern, $options: "i" } },
            {
              "application.businessName": {
                $regex: pattern,
                $options: "i",
              },
            },
          ],
        },
      });
    }

    pipeline.push(
      { $sort: SORT_OPTIONS[params.sort] },
      {
        $facet: {
          items: [
            { $skip: params.skip },
            { $limit: params.limit },
            buildOrderCountLookup(),
            ADD_ORDERS_COUNT,
            { $project: LISTING_PROJECTION },
          ],
          total: [{ $count: "count" }],
        },
      },
    );

    const [result] = await listingsCollection()
      .aggregate<{
        items: AdminListingAggregateDocument[];
        total: Array<{ count: number }>;
      }>(pipeline)
      .toArray();

    return {
      items: result?.items ?? [],
      total: result?.total[0]?.count ?? 0,
    };
  },

  async findAggregatedById(
    listingId: ObjectId,
  ): Promise<AdminListingAggregateDocument | null> {
    const [listing] = await listingsCollection()
      .aggregate<AdminListingAggregateDocument>([
        { $match: { ...buildBaseFilter(), _id: listingId } },
        { $addFields: { _effectiveStatus: EFFECTIVE_STATUS_EXPRESSION } },
        ...buildSellerLookupStages(),
        buildOrderCountLookup(),
        ADD_ORDERS_COUNT,
        { $project: LISTING_PROJECTION },
        { $limit: 1 },
      ])
      .toArray();

    return listing ?? null;
  },

  findRawById(listingId: ObjectId) {
    return listingsCollection().findOne({ ...buildBaseFilter(), _id: listingId });
  },

  async findCategories(): Promise<string[]> {
    const categories = await listingsCollection().distinct(
      "categoryId",
      buildBaseFilter(),
    );

    return categories
      .filter(
        (category): category is string =>
          typeof category === "string" && category.trim().length > 0,
      )
      .sort((a, b) => a.localeCompare(b));
  },

  reviewPendingListing(
    listingId: ObjectId,
    updates: AdminListingUpdateFields,
  ) {
    return listingsCollection().findOneAndUpdate(
      {
        _id: listingId,
        isDeleted: { $ne: true },
        status: { $ne: "deleted" },
        $or: [
          { status: "pending" },
          { status: { $exists: false } },
          { status: { $type: "null" } },
        ],
      },
      { $set: updates },
      { returnDocument: "after" },
    );
  },

  updateListingFeature(
    listingId: ObjectId,
    featured: boolean,
    requireVisibleStatus: boolean,
  ) {
    const filter: Filter<AdminListingDocument> = {
      _id: listingId,
      isDeleted: { $ne: true },
      status: { $ne: "deleted" },
      isFeatured: featured ? { $ne: true } : true,
    };

    if (requireVisibleStatus) {
      filter.status = { $in: ["approved", "active"] };
    }

    if (featured) {
      filter.isActive = { $ne: false };
    }

    return listingsCollection().findOneAndUpdate(
      filter,
      { $set: { isFeatured: featured, updatedAt: new Date() } },
      { returnDocument: "after" },
    );
  },

  async softDeleteListing(listingId: ObjectId) {
    const filter = { ...buildBaseFilter(), _id: listingId };
    const listing = await listingsCollection().findOne(filter);
    if (!listing) return null;

    const ordersCount = await countOrdersForListing(listingId);
    const now = new Date();

    const result = await listingsCollection().updateOne(filter, {
      $set: {
        isDeleted: true,
        deletedAt: now,
        isActive: false,
        isFeatured: false,
        previousStatus: normalizeRawStatus(listing.status),
        status: "deleted",
        updatedAt: now,
      },
    });

    if (result.modifiedCount === 0) return null;

    return { listing, ordersCount };
  },
};

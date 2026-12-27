import { ObjectId, type Document } from "mongodb";
import { db } from "../../config/database.js";

export type ReviewDocument = {
  _id?: ObjectId;
  userId: ObjectId;
  orderId: ObjectId;
  listingId: ObjectId | null;
  sellerId?: string;
  rating: number;
  comment: string;
  status: string;
  isDeleted?: boolean;
  deletedAt?: Date | string;
  deletedBy?: string;
  removalReason?: string | null;
  previousStatus?: string;
  createdAt: Date;
  updatedAt: Date;
};

export type ReviewOrderDocument = {
  _id: ObjectId;
  buyerId?: string | ObjectId;
  sellerId?: string | ObjectId;
  listingId?: ObjectId | string;
  amount?: number;
  status?: string;
  orderStatus?: string;
  orderNumber?: string;
  paymentStatus?: string;
  listingSnapshot?: {
    title?: string;
    image?: string;
    price?: number;
    condition?: string;
    location?: string;
  } | null;
  deliveredAt?: Date | string;
  updatedAt?: Date | string;
  createdAt?: Date | string;
};

export type ReviewListingDocument = {
  _id: ObjectId;
  title: string;
  images?: string[];
  price?: number;
  condition?: string;
  location?: string;
  status?: string;
  sellerId?: string | ObjectId;
};

export type ReviewReviewerDocument = {
  _id?: ObjectId | string;
  name?: string;
  email?: string;
  image?: string;
  profileImage?: string;
};

export type PublicSellerReviewDocument = {
  _id: ObjectId;
  rating: number;
  comment: string;
  status?: string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  listingId?: ObjectId | null;
  reviewer?: ReviewReviewerDocument | null;
  listing?: ReviewListingDocument | null;
};

export type PublicSellerReviewsResult = {
  items: PublicSellerReviewDocument[];
  total: number;
  averageRating: number;
};

export type EligibleReviewOrderDocument = {
  _id: ObjectId;
  orderNumber?: string;
  deliveredAt?: Date | string;
  updatedAt?: Date | string;
  createdAt?: Date | string;
  listingId?: string | ObjectId;
  listingSnapshot?: ReviewOrderDocument["listingSnapshot"];
  listing?: ReviewListingDocument | null;
};

const reviewsCollection = () => db.collection<ReviewDocument>("reviews");
const ordersCollection = () => db.collection<ReviewOrderDocument>("orders");
const listingsCollection = () =>
  db.collection<ReviewListingDocument>("listings");

let indexesPromise: Promise<string[]> | null = null;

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

function toIdStringExpression(input: unknown): Document {
  return {
    $convert: {
      input,
      to: "string",
      onError: null,
      onNull: null,
    },
  };
}

export const reviewRepository = {
  ensureIndexes() {
    if (!indexesPromise) {
      indexesPromise = Promise.all([
        reviewsCollection().createIndex(
          { userId: 1, orderId: 1 },
          { unique: true, name: "review_user_order_unique" },
        ),
        reviewsCollection().createIndex(
          { userId: 1, createdAt: -1 },
          { name: "review_user_created" },
        ),
      ]).catch((error: unknown) => {
        indexesPromise = null;
        throw error;
      });
    }
    return indexesPromise;
  },

  findByUser(userId: ObjectId) {
    return reviewsCollection()
      .find({ userId })
      .sort({ createdAt: -1 })
      .toArray();
  },

  findOne(userId: ObjectId, orderId: ObjectId) {
    return reviewsCollection().findOne({ userId, orderId });
  },

  async insert(document: ReviewDocument) {
    const result = await reviewsCollection().insertOne(document);
    return { ...document, _id: result.insertedId };
  },

  findOrderById(orderId: ObjectId) {
    return ordersCollection().findOne({ _id: orderId });
  },

  findOrdersByIds(orderIds: ObjectId[]) {
    if (!orderIds.length) return Promise.resolve([] as ReviewOrderDocument[]);
    return ordersCollection()
      .find({ _id: { $in: orderIds } })
      .toArray();
  },

  findListingsByIds(listingIds: ObjectId[]) {
    if (!listingIds.length)
      return Promise.resolve([] as ReviewListingDocument[]);
    return listingsCollection()
      .find({ _id: { $in: listingIds } })
      .toArray();
  },

  async findPublicBySeller(
    sellerId: ObjectId,
    page: number,
    limit: number,
  ): Promise<PublicSellerReviewsResult> {
    const sellerIdHex = sellerId.toHexString();
    const skip = (page - 1) * limit;

    const pipeline: Document[] = [
      {
        $match: {
          isDeleted: { $ne: true },
          status: { $nin: ["removed", "rejected", "pending", "hidden"] },
        },
      },
      {
        $lookup: {
          from: "orders",
          localField: "orderId",
          foreignField: "_id",
          as: "_orderDocs",
        },
      },
      {
        $lookup: {
          from: "listings",
          let: {
            listingId: {
              $ifNull: [
                "$listingId",
                { $arrayElemAt: ["$_orderDocs.listingId", 0] },
              ],
            },
          },
          pipeline: [
            {
              $match: {
                $expr: {
                  $eq: ["$_id", toObjectIdExpression("$$listingId")],
                },
              },
            },
            {
              $project: {
                title: 1,
                images: 1,
                sellerId: 1,
              },
            },
          ],
          as: "_listingDocs",
        },
      },
      {
        $addFields: {
          _order: { $arrayElemAt: ["$_orderDocs", 0] },
          _listing: { $arrayElemAt: ["$_listingDocs", 0] },
        },
      },
      {
        $addFields: {
          _effectiveSellerId: {
            $ifNull: [
              "$sellerId",
              {
                $ifNull: ["$_order.sellerId", "$_listing.sellerId"],
              },
            ],
          },
        },
      },
      {
        $match: {
          $expr: {
            $eq: [toIdStringExpression("$_effectiveSellerId"), sellerIdHex],
          },
        },
      },
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $facet: {
          items: [
            { $skip: skip },
            { $limit: limit },
            {
              $lookup: {
                from: "user",
                let: { reviewerId: "$userId" },
                pipeline: [
                  {
                    $match: {
                      $expr: {
                        $eq: ["$_id", toObjectIdExpression("$$reviewerId")],
                      },
                    },
                  },
                  {
                    $project: {
                      name: 1,
                      image: 1,
                      profileImage: 1,
                    },
                  },
                  { $limit: 1 },
                ],
                as: "_reviewerDocs",
              },
            },
            {
              $addFields: {
                _reviewer: { $arrayElemAt: ["$_reviewerDocs", 0] },
              },
            },
            {
              $project: {
                _id: 1,
                rating: 1,
                comment: 1,
                status: 1,
                createdAt: 1,
                updatedAt: 1,
                listingId: 1,
                reviewer: { $ifNull: ["$_reviewer", null] },
                listing: {
                  $cond: [
                    { $ifNull: ["$_listing", false] },
                    {
                      _id: "$_listing._id",
                      title: {
                        $ifNull: ["$_listing.title", "Listing unavailable"],
                      },
                      images: { $ifNull: ["$_listing.images", []] },
                    },
                    null,
                  ],
                },
              },
            },
          ],
          summary: [
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                averageRating: { $avg: "$rating" },
              },
            },
          ],
        },
      },
    ];

    const [result] = await reviewsCollection()
      .aggregate<{
        items: PublicSellerReviewDocument[];
        summary: Array<{ total: number; averageRating: number }>;
      }>(pipeline)
      .toArray();

    const summary = result?.summary[0];

    return {
      items: result?.items ?? [],
      total: summary?.total ?? 0,
      averageRating:
        typeof summary?.averageRating === "number" &&
        Number.isFinite(summary.averageRating)
          ? summary.averageRating
          : 0,
    };
  },

  findEligibleOrdersForSeller(userId: ObjectId, sellerId: ObjectId) {
    const userIdHex = userId.toHexString();
    const sellerIdHex = sellerId.toHexString();

    return ordersCollection()
      .aggregate<EligibleReviewOrderDocument>([
        {
          $match: {
            buyerId: { $in: [userId, userIdHex] },
          },
        },
        {
          $addFields: {
            _effectiveStatus: {
              $ifNull: ["$status", { $ifNull: ["$orderStatus", "pending"] }],
            },
          },
        },
        {
          $match: {
            $expr: {
              $eq: [
                {
                  $toLower: {
                    $trim: { input: toIdStringExpression("$_effectiveStatus") },
                  },
                },
                "delivered",
              ],
            },
          },
        },
        {
          $lookup: {
            from: "listings",
            let: { listingId: "$listingId" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ["$_id", toObjectIdExpression("$$listingId")],
                  },
                },
              },
              {
                $project: {
                  title: 1,
                  images: 1,
                  sellerId: 1,
                },
              },
              { $limit: 1 },
            ],
            as: "_listingDocs",
          },
        },
        {
          $addFields: {
            _listing: { $arrayElemAt: ["$_listingDocs", 0] },
          },
        },
        {
          $addFields: {
            _effectiveSellerId: {
              $ifNull: ["$sellerId", "$_listing.sellerId"],
            },
          },
        },
        {
          $match: {
            $expr: {
              $eq: [
                toIdStringExpression("$_effectiveSellerId"),
                sellerIdHex,
              ],
            },
          },
        },
        {
          $lookup: {
            from: "reviews",
            let: {
              orderObjectId: "$_id",
              userObjectId: { $literal: userId },
              userIdHex: { $literal: userIdHex },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ["$orderId", "$$orderObjectId"] },
                      {
                        $or: [
                          { $eq: ["$userId", "$$userObjectId"] },
                          { $eq: ["$userId", "$$userIdHex"] },
                        ],
                      },
                    ],
                  },
                },
              },
              { $limit: 1 },
              { $project: { _id: 1 } },
            ],
            as: "_reviewDocs",
          },
        },
        { $match: { _reviewDocs: { $size: 0 } } },
        { $sort: { deliveredAt: -1, updatedAt: -1, createdAt: -1 } },
        { $limit: 20 },
        {
          $project: {
            _id: 1,
            orderNumber: 1,
            deliveredAt: 1,
            updatedAt: 1,
            createdAt: 1,
            listingId: 1,
            listingSnapshot: 1,
            listing: "$_listing",
          },
        },
      ])
      .toArray();
  },

  findPublicTestimonials(limit: number) {
    return reviewsCollection()
      .aggregate<PublicSellerReviewDocument>([
        {
          $match: {
            isDeleted: { $ne: true },
            status: { $nin: ["removed", "rejected", "pending", "hidden"] },
            rating: { $gte: 1 },
          },
        },
        { $sort: { rating: -1, createdAt: -1, _id: -1 } },
        { $limit: limit },
        {
          $lookup: {
            from: "user",
            let: { userId: "$userId" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ["$_id", toObjectIdExpression("$$userId")],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                  name: 1,
                  image: 1,
                  profileImage: 1,
                },
              },
            ],
            as: "_reviewerDocs",
          },
        },
        {
          $lookup: {
            from: "orders",
            localField: "orderId",
            foreignField: "_id",
            as: "_orderDocs",
          },
        },
        {
          $addFields: {
            _order: { $arrayElemAt: ["$_orderDocs", 0] },
          },
        },
        {
          $lookup: {
            from: "listings",
            let: {
              listingId: {
                $ifNull: ["$listingId", "$_order.listingId"],
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ["$_id", toObjectIdExpression("$$listingId")],
                  },
                },
              },
              { $project: { _id: 1, title: 1 } },
            ],
            as: "_listingDocs",
          },
        },
        {
          $project: {
            _id: 1,
            rating: 1,
            comment: 1,
            status: 1,
            createdAt: 1,
            updatedAt: 1,
            listingId: 1,
            reviewer: { $arrayElemAt: ["$_reviewerDocs", 0] },
            listing: { $arrayElemAt: ["$_listingDocs", 0] },
          },
        },
      ])
      .toArray();
  },
};

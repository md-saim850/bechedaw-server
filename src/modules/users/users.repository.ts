import type { Document, ObjectId } from "mongodb";
import { db } from "../../config/database.js";
import type {
  ProfileUpdateFields,
  UserProfileDocument,
} from "./users.types.js";

const usersCollection = () => db.collection<UserProfileDocument>("user");
const ordersCollection = () => db.collection("orders");
const wishlistsCollection = () => db.collection("wishlists");
const reviewsCollection = () => db.collection("reviews");

const EFFECTIVE_ORDER_STATUS = {
  $ifNull: ["$status", { $ifNull: ["$orderStatus", "pending"] }],
};

const EFFECTIVE_PAYMENT_STATUS = {
  $ifNull: ["$paymentStatus", "unpaid"],
};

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

export type BuyerOrderStatsAggregate = {
  totalOrders: number;
  totalAmountSpent: number;
};

export type BuyerRecentOrderAggregate = {
  _id: ObjectId;
  orderNumber?: string;
  listingId?: ObjectId | string;
  amount?: number;
  status?: string;
  orderStatus?: string;
  paymentStatus?: string;
  createdAt?: Date | string;
  listingSnapshot?: {
    title?: string;
    image?: string | null;
  } | null;
  _listing?: {
    _id: ObjectId;
    title?: string;
    images?: string[];
  } | null;
};

export type BuyerRecentReviewAggregate = {
  _id: ObjectId;
  rating?: number;
  comment?: string;
  createdAt?: Date | string;
  listingId?: ObjectId | string | null;
  _order?: {
    listingId?: ObjectId | string;
    listingSnapshot?: {
      title?: string;
      image?: string | null;
    } | null;
  } | null;
  _listing?: {
    _id: ObjectId;
    title?: string;
    images?: string[];
  } | null;
};

export const usersRepository = {
  findById(userId: ObjectId) {
    return usersCollection().findOne({ _id: userId });
  },

  async updateProfile(userId: ObjectId, fields: ProfileUpdateFields) {
    const update: Record<string, unknown> = { updatedAt: new Date() };
    if (fields.name !== undefined) update.name = fields.name;
    if (fields.image !== undefined) update.image = fields.image;
    if (fields.phone !== undefined) update.phone = fields.phone;
    if (fields.address !== undefined) update.address = fields.address;

    await usersCollection().updateOne({ _id: userId }, { $set: update });
    return usersCollection().findOne({ _id: userId });
  },

  async getBuyerOrderStats(
    buyerIds: Array<string | ObjectId>,
  ): Promise<BuyerOrderStatsAggregate> {
    const [result] = await ordersCollection()
      .aggregate<BuyerOrderStatsAggregate>([
        { $match: { buyerId: { $in: buyerIds } } },
        {
          $addFields: {
            _effectiveStatus: EFFECTIVE_ORDER_STATUS,
            _effectivePaymentStatus: EFFECTIVE_PAYMENT_STATUS,
            _amount: {
              $convert: {
                input: "$amount",
                to: "double",
                onError: 0,
                onNull: 0,
              },
            },
          },
        },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            totalAmountSpent: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$_effectivePaymentStatus", "paid"] },
                      { $ne: ["$_effectiveStatus", "cancelled"] },
                    ],
                  },
                  "$_amount",
                  0,
                ],
              },
            },
          },
        },
      ])
      .toArray();

    return {
      totalOrders: result?.totalOrders ?? 0,
      totalAmountSpent: result?.totalAmountSpent ?? 0,
    };
  },

  countBuyerWishlist(buyerIds: Array<string | ObjectId>) {
    return wishlistsCollection().countDocuments({
      userId: { $in: buyerIds },
    });
  },

  countBuyerReviews(buyerIds: Array<string | ObjectId>) {
    return reviewsCollection().countDocuments({
      userId: { $in: buyerIds },
      isDeleted: { $ne: true },
    });
  },

  findRecentBuyerOrders(buyerIds: Array<string | ObjectId>, limit = 5) {
    return ordersCollection()
      .aggregate<BuyerRecentOrderAggregate>([
        { $match: { buyerId: { $in: buyerIds } } },
        { $sort: { createdAt: -1, _id: -1 } },
        { $limit: limit },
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
              { $project: { title: 1, images: 1 } },
            ],
            as: "_listingDocs",
          },
        },
        {
          $addFields: {
            _listing: { $arrayElemAt: ["$_listingDocs", 0] },
          },
        },
        { $project: { _listingDocs: 0 } },
      ])
      .toArray();
  },

  findRecentBuyerReviews(buyerIds: Array<string | ObjectId>, limit = 5) {
    return reviewsCollection()
      .aggregate<BuyerRecentReviewAggregate>([
        {
          $match: {
            userId: { $in: buyerIds },
            isDeleted: { $ne: true },
          },
        },
        { $sort: { createdAt: -1, _id: -1 } },
        { $limit: limit },
        {
          $lookup: {
            from: "orders",
            let: { orderId: "$orderId" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ["$_id", toObjectIdExpression("$$orderId")],
                  },
                },
              },
              { $project: { listingId: 1, listingSnapshot: 1 } },
            ],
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
              { $project: { title: 1, images: 1 } },
            ],
            as: "_listingDocs",
          },
        },
        {
          $addFields: {
            _listing: { $arrayElemAt: ["$_listingDocs", 0] },
          },
        },
        { $project: { _orderDocs: 0, _listingDocs: 0 } },
      ])
      .toArray();
  },
};

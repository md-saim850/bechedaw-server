import { ObjectId, type Filter } from "mongodb";
import { db } from "../../config/database.js";
import type {
  AdminUserDocument,
  AdminUserOrderAggregate,
  AdminUserOrderStatsAggregate,
  AdminUserUpdateFields,
} from "./adminUsers.types.js";

const usersCollection = () => db.collection<AdminUserDocument>("user");
const ordersCollection = () => db.collection("orders");
const applicationsCollection = () => db.collection("sellerApplications");

const EFFECTIVE_ORDER_STATUS = {
  $toLower: { $ifNull: ["$status", { $ifNull: ["$orderStatus", "pending"] }] },
};

const EFFECTIVE_PAYMENT_STATUS = {
  $toLower: { $ifNull: ["$paymentStatus", "unpaid"] },
};

const AMOUNT_EXPRESSION = {
  $convert: {
    input: "$amount",
    to: "double",
    onError: 0,
    onNull: 0,
  },
};

const USER_PROJECTION = {
  _id: 1,
  name: 1,
  email: 1,
  image: 1,
  phone: 1,
  address: 1,
  role: 1,
  sellerStatus: 1,
  isBanned: 1,
  emailVerified: 1,
  createdAt: 1,
  updatedAt: 1,
};

function toObjectIdExpression(input: string) {
  return {
    $convert: {
      input,
      to: "objectId",
      onError: null,
      onNull: null,
    },
  };
}

function buildUserOrderMatch(userId: string) {
  return {
    $expr: {
      $eq: [
        {
          $convert: {
            input: "$buyerId",
            to: "string",
            onError: null,
            onNull: null,
          },
        },
        userId,
      ],
    },
  };
}

export const adminUsersRepository = {
  findUsers(filter: Filter<AdminUserDocument>, skip: number, limit: number) {
    return usersCollection()
      .find(filter, { projection: USER_PROJECTION })
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .toArray();
  },

  countUsers(filter: Filter<AdminUserDocument>) {
    return usersCollection().countDocuments(filter);
  },

  findUserById(id: ObjectId) {
    return usersCollection().findOne(
      { _id: id },
      { projection: USER_PROJECTION },
    );
  },

  updateUserById(id: ObjectId, fields: AdminUserUpdateFields) {
    return usersCollection().findOneAndUpdate(
      { _id: id },
      { $set: fields },
      { returnDocument: "after", projection: USER_PROJECTION },
    );
  },

  async getUserOrderStats(userId: string): Promise<AdminUserOrderStatsAggregate> {
    const [result] = await ordersCollection()
      .aggregate<AdminUserOrderStatsAggregate>([
        { $match: buildUserOrderMatch(userId) },
        {
          $addFields: {
            _effectiveStatus: EFFECTIVE_ORDER_STATUS,
            _effectivePaymentStatus: EFFECTIVE_PAYMENT_STATUS,
            _amount: AMOUNT_EXPRESSION,
          },
        },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            totalSpent: {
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

    return result ?? { totalOrders: 0, totalSpent: 0 };
  },

  async findOrdersByUser(
    userId: string,
    skip: number,
    limit: number,
  ): Promise<{ items: AdminUserOrderAggregate[]; total: number }> {
    const [result] = await ordersCollection()
      .aggregate<{
        items: AdminUserOrderAggregate[];
        total: Array<{ count: number }>;
      }>([
        { $match: buildUserOrderMatch(userId) },
        {
          $addFields: {
            _effectiveStatus: EFFECTIVE_ORDER_STATUS,
            _effectivePaymentStatus: EFFECTIVE_PAYMENT_STATUS,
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
                  from: "listings",
                  let: { listingId: "$listingId" },
                  pipeline: [
                    {
                      $match: {
                        $expr: {
                          $eq: [
                            "$_id",
                            {
                              $cond: [
                                { $eq: [{ $type: "$$listingId" }, "objectId"] },
                                "$$listingId",
                                toObjectIdExpression("$$listingId"),
                              ],
                            },
                          ],
                        },
                      },
                    },
                    { $project: { title: 1, images: 1 } },
                  ],
                  as: "listing",
                },
              },
              {
                $project: {
                  _id: 1,
                  orderNumber: 1,
                  listingId: 1,
                  amount: 1,
                  createdAt: 1,
                  snapshotTitle: "$listingSnapshot.title",
                  snapshotImage: "$listingSnapshot.image",
                  listingTitle: { $arrayElemAt: ["$listing.title", 0] },
                  listingImages: { $arrayElemAt: ["$listing.images", 0] },
                  effectiveStatus: "$_effectiveStatus",
                  effectivePaymentStatus: "$_effectivePaymentStatus",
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

  async approvePendingSellerApplications(userId: ObjectId, now: Date) {
    await applicationsCollection().updateMany(
      { userId, status: "pending" },
      {
        $set: {
          status: "approved",
          rejectionReason: null,
          updatedAt: now,
        },
      },
    );
  },
};

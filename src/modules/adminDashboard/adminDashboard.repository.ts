import { db } from "../../config/database.js";
import type {
  CountAggregate,
  MonthlyCountAggregate,
  MonthlyOrderAggregate,
  OrderStatsAggregate,
  RecentOrderAggregate,
  RecentSellerApplicationAggregate,
  UserStatsAggregate,
} from "./adminDashboard.types.js";

const usersCollection = () => db.collection("user");
const listingsCollection = () => db.collection("listings");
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

const CREATED_DATE_EXPRESSION = {
  $convert: {
    input: "$createdAt",
    to: "date",
    onError: null,
    onNull: null,
  },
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

export const adminDashboardRepository = {
  async getUserStats(): Promise<UserStatsAggregate> {
    const [result] = await usersCollection()
      .aggregate<UserStatsAggregate>([
        { $match: { role: { $ne: "admin" } } },
        {
          $group: {
            _id: null,
            totalUsers: { $sum: 1 },
            totalSellers: {
              $sum: { $cond: [{ $eq: ["$role", "seller"] }, 1, 0] },
            },
          },
        },
      ])
      .toArray();

    return result ?? { totalUsers: 0, totalSellers: 0 };
  },

  async getListingStats(): Promise<CountAggregate> {
    const [result] = await listingsCollection()
      .aggregate<CountAggregate>([
        {
          $match: {
            isDeleted: { $ne: true },
            status: { $ne: "deleted" },
          },
        },
        { $count: "total" },
      ])
      .toArray();

    return result ?? { total: 0 };
  },

  async getOrderStats(): Promise<OrderStatsAggregate> {
    const [result] = await ordersCollection()
      .aggregate<OrderStatsAggregate>([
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
            totalOrders: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $ne: ["$_effectiveStatus", "cancelled"] },
                      { $ne: ["$_effectivePaymentStatus", "failed"] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            totalRevenue: {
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

    return result ?? { totalOrders: 0, totalRevenue: 0 };
  },

  async getMonthlyListingCounts(
    startDate: Date,
  ): Promise<MonthlyCountAggregate[]> {
    return listingsCollection()
      .aggregate<MonthlyCountAggregate>([
        {
          $addFields: {
            _createdDate: CREATED_DATE_EXPRESSION,
          },
        },
        {
          $match: {
            _createdDate: { $gte: startDate },
            isDeleted: { $ne: true },
            status: { $ne: "deleted" },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: { format: "%Y-%m", date: "$_createdDate" },
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ])
      .toArray();
  },

  async getMonthlyOrderCounts(
    startDate: Date,
  ): Promise<MonthlyOrderAggregate[]> {
    return ordersCollection()
      .aggregate<MonthlyOrderAggregate>([
        {
          $addFields: {
            _createdDate: CREATED_DATE_EXPRESSION,
            _effectiveStatus: EFFECTIVE_ORDER_STATUS,
            _effectivePaymentStatus: EFFECTIVE_PAYMENT_STATUS,
            _amount: AMOUNT_EXPRESSION,
          },
        },
        {
          $match: {
            _createdDate: { $gte: startDate },
            _effectiveStatus: { $ne: "cancelled" },
            _effectivePaymentStatus: { $ne: "failed" },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: { format: "%Y-%m", date: "$_createdDate" },
            },
            orders: { $sum: 1 },
            revenue: {
              $sum: {
                $cond: [
                  { $eq: ["$_effectivePaymentStatus", "paid"] },
                  "$_amount",
                  0,
                ],
              },
            },
          },
        },
        { $sort: { _id: 1 } },
      ])
      .toArray();
  },

  async getRecentOrders(limit: number): Promise<RecentOrderAggregate[]> {
    return ordersCollection()
      .aggregate<RecentOrderAggregate>([
        {
          $addFields: {
            _effectiveStatus: EFFECTIVE_ORDER_STATUS,
            _effectivePaymentStatus: EFFECTIVE_PAYMENT_STATUS,
          },
        },
        {
          $match: {
            _effectiveStatus: { $ne: "cancelled" },
            _effectivePaymentStatus: { $ne: "failed" },
          },
        },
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
          $lookup: {
            from: "user",
            let: { buyerId: "$buyerId" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: [
                      "$_id",
                      {
                        $cond: [
                          { $eq: [{ $type: "$$buyerId" }, "objectId"] },
                          "$$buyerId",
                          toObjectIdExpression("$$buyerId"),
                        ],
                      },
                    ],
                  },
                },
              },
              { $project: { name: 1, email: 1 } },
            ],
            as: "buyer",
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
            buyerName: { $arrayElemAt: ["$buyer.name", 0] },
            buyerEmail: { $arrayElemAt: ["$buyer.email", 0] },
            effectiveStatus: "$_effectiveStatus",
            effectivePaymentStatus: "$_effectivePaymentStatus",
          },
        },
      ])
      .toArray();
  },

  async getRecentSellerApplications(
    limit: number,
  ): Promise<RecentSellerApplicationAggregate[]> {
    return applicationsCollection()
      .aggregate<RecentSellerApplicationAggregate>([
        { $sort: { createdAt: -1, _id: -1 } },
        { $limit: limit },
        {
          $lookup: {
            from: "user",
            let: { userId: "$userId" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: [
                      "$_id",
                      {
                        $cond: [
                          { $eq: [{ $type: "$$userId" }, "objectId"] },
                          "$$userId",
                          toObjectIdExpression("$$userId"),
                        ],
                      },
                    ],
                  },
                },
              },
              { $project: { name: 1, email: 1 } },
            ],
            as: "applicant",
          },
        },
        {
          $project: {
            _id: 1,
            userId: 1,
            businessName: 1,
            logo: { $ifNull: ["$logo", ""] },
            status: 1,
            createdAt: 1,
            applicantName: { $arrayElemAt: ["$applicant.name", 0] },
            applicantEmail: { $arrayElemAt: ["$applicant.email", 0] },
          },
        },
      ])
      .toArray();
  },
};

import { ObjectId, type Document, type Filter } from "mongodb";
import { db } from "../../config/database.js";
import type {
  AdminSellerApplicationDocument,
  AdminSellerListDocument,
  AdminSellerUpdateFields,
  AdminSellerUserDocument,
} from "./adminSellers.types.js";

const usersCollection = () =>
  db.collection<AdminSellerUserDocument>("user");
const applicationsCollection = () =>
  db.collection<AdminSellerApplicationDocument>("sellerApplications");

const USER_PROJECTION = {
  name: 1,
  email: 1,
  image: 1,
  phone: 1,
  role: 1,
  sellerStatus: 1,
  isBanned: 1,
  emailVerified: 1,
  createdAt: 1,
  updatedAt: 1,
};

const EFFECTIVE_SELLER_STATUS = {
  $let: {
    vars: {
      rawStatus: {
        $toLower: {
          $toString: { $ifNull: ["$sellerStatus", ""] },
        },
      },
    },
    in: {
      $switch: {
        branches: [
          {
            case: {
              $in: [
                "$$rawStatus",
                ["pending", "rejected", "suspended"],
              ],
            },
            then: "$$rawStatus",
          },
          { case: { $eq: ["$role", "seller"] }, then: "approved" },
          { case: { $eq: ["$$rawStatus", "approved"] }, then: "approved" },
        ],
        default: "none",
      },
    },
  },
};

function buildSellerBaseFilter(): Filter<AdminSellerUserDocument> {
  return { role: "seller" };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const adminSellersRepository = {
  async findSellers(params: {
    search: string;
    status?: string;
    skip: number;
    limit: number;
  }): Promise<{ items: AdminSellerListDocument[]; total: number }> {
    const pipeline: Document[] = [
      { $match: buildSellerBaseFilter() },
    ];

    if (params.status) {
      pipeline.push({
        $match: {
          $expr: { $eq: [EFFECTIVE_SELLER_STATUS, params.status] },
        },
      });
    }

    pipeline.push(
      {
        $lookup: {
          from: "sellerApplications",
          localField: "_id",
          foreignField: "userId",
          as: "_applications",
        },
      },
      {
        $addFields: {
          application: { $arrayElemAt: ["$_applications", 0] },
          resolvedSellerStatus: EFFECTIVE_SELLER_STATUS,
        },
      },
    );

    if (params.search) {
      const pattern = escapeRegex(params.search);
      pipeline.push({
        $match: {
          $or: [
            { name: { $regex: pattern, $options: "i" } },
            { email: { $regex: pattern, $options: "i" } },
            { phone: { $regex: pattern, $options: "i" } },
            {
              "application.businessName": {
                $regex: pattern,
                $options: "i",
              },
            },
            { "application.phone": { $regex: pattern, $options: "i" } },
          ],
        },
      });
    }

    pipeline.push(
      {
        $addFields: {
          _sortDate: { $ifNull: ["$application.createdAt", "$createdAt"] },
        },
      },
      { $sort: { _sortDate: -1, _id: -1 } },
      {
        $facet: {
          items: [
            { $skip: params.skip },
            { $limit: params.limit },
            {
              $project: {
                _id: 1,
                name: 1,
                email: 1,
                image: 1,
                phone: 1,
                role: 1,
                sellerStatus: 1,
                isBanned: 1,
                emailVerified: 1,
                createdAt: 1,
                updatedAt: 1,
                resolvedSellerStatus: 1,
                application: 1,
              },
            },
          ],
          total: [{ $count: "count" }],
        },
      },
    );

    const [result] = await db
      .collection("user")
      .aggregate<{
        items: AdminSellerListDocument[];
        total: Array<{ count: number }>;
      }>(pipeline)
      .toArray();

    return {
      items: result?.items ?? [],
      total: result?.total[0]?.count ?? 0,
    };
  },

  findSellerUserById(userId: ObjectId) {
    return usersCollection().findOne(
      {
        ...buildSellerBaseFilter(),
        _id: userId,
      },
      { projection: USER_PROJECTION },
    );
  },

  findUserById(userId: ObjectId) {
    return usersCollection().findOne(
      { _id: userId },
      { projection: { _id: 1, role: 1, isBanned: 1 } },
    );
  },

  findApplicationByUserId(userId: ObjectId) {
    return applicationsCollection().findOne({ userId });
  },

  updateUserById(userId: ObjectId, fields: AdminSellerUpdateFields) {
    return usersCollection().findOneAndUpdate(
      { _id: userId, role: "seller" },
      { $set: fields },
      { returnDocument: "after", projection: USER_PROJECTION },
    );
  },

  approvePendingSellerById(userId: ObjectId, now: Date) {
    return usersCollection().findOneAndUpdate(
      {
        _id: userId,
        role: "seller",
        $expr: {
          $eq: [
            {
              $toLower: {
                $trim: {
                  input: { $toString: { $ifNull: ["$sellerStatus", ""] } },
                },
              },
            },
            "pending",
          ],
        },
      },
      { $set: { sellerStatus: "approved", updatedAt: now } },
      { returnDocument: "after", projection: USER_PROJECTION },
    );
  },

  approvePendingApplicationByUserId(
    userId: ObjectId,
    adminId: ObjectId,
    now: Date,
  ) {
    return applicationsCollection().updateOne(
      { userId, status: "pending" },
      {
        $set: {
          status: "approved",
          rejectionReason: null,
          approvedAt: now,
          approvedBy: adminId,
          rejectedAt: null,
          rejectedBy: null,
          updatedAt: now,
        },
      },
    );
  },
};

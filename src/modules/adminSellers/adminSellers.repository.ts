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

const SELLER_STATUS_VALUES = [
  "pending",
  "approved",
  "rejected",
  "suspended",
] as const;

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

function buildSellerBaseFilter(): Filter<Document> {
  return {
    role: { $ne: "admin" },
    $or: [
      { role: "seller" },
      { sellerStatus: { $in: [...SELLER_STATUS_VALUES] } },
    ],
  };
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
      {
        $match: {
          resolvedSellerStatus: {
            $in: params.status
              ? [params.status]
              : [...SELLER_STATUS_VALUES],
          },
        },
      },
    ];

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
      } as Filter<AdminSellerUserDocument>,
      { projection: USER_PROJECTION },
    );
  },

  findApplicationByUserId(userId: ObjectId) {
    return applicationsCollection().findOne({ userId });
  },

  updateUserById(userId: ObjectId, fields: AdminSellerUpdateFields) {
    return usersCollection().findOneAndUpdate(
      { _id: userId, role: { $ne: "admin" } },
      { $set: fields },
      { returnDocument: "after", projection: USER_PROJECTION },
    );
  },
};

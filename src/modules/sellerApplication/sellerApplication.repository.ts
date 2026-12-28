import type { ObjectId } from "mongodb";
import { db } from "../../config/database.js";
import type {
  SellerApplicationDocument,
  SellerUserDocument,
} from "./sellerApplication.types.js";

const applicationsCollection = () =>
  db.collection<SellerApplicationDocument>("sellerApplications");
const usersCollection = () => db.collection<SellerUserDocument>("user");

let indexesPromise: Promise<string> | null = null;

export const sellerApplicationRepository = {
  ensureIndexes() {
    if (!indexesPromise) {
      indexesPromise = applicationsCollection()
        .createIndex(
          { userId: 1 },
          { unique: true, name: "seller_application_user_unique" },
        )
        .catch((error: unknown) => {
          indexesPromise = null;
          throw error;
        });
    }
    return indexesPromise;
  },

  findByUserId(userId: ObjectId) {
    return applicationsCollection().findOne({ userId });
  },

  findById(id: ObjectId) {
    return applicationsCollection().findOne({ _id: id });
  },

  findDocumentByUrl(documentUrl: string) {
    return applicationsCollection().findOne({ documentUrl });
  },

  findAll() {
    return applicationsCollection().find().sort({ createdAt: -1 }).toArray();
  },

  async findAdminPage(params: {
    status?: string;
    q: string;
    skip: number;
    limit: number;
  }) {
    const pipeline: import("mongodb").Document[] = [
      {
        $lookup: {
          from: "user",
          localField: "userId",
          foreignField: "_id",
          pipeline: [{ $project: { _id: 0, name: 1, email: 1, phone: 1 } }],
          as: "_user",
        },
      },
      { $unwind: { path: "$_user", preserveNullAndEmptyArrays: true } },
    ];
    if (params.status) pipeline.push({ $match: { status: params.status } });
    if (params.q) {
      const escaped = params.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      pipeline.push({
        $match: {
          $or: [
            { businessName: { $regex: escaped, $options: "i" } },
            { "_user.name": { $regex: escaped, $options: "i" } },
            { "_user.email": { $regex: escaped, $options: "i" } },
          ],
        },
      });
    }
    pipeline.push(
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $facet: {
          items: [{ $skip: params.skip }, { $limit: params.limit }],
          total: [{ $count: "count" }],
        },
      },
    );
    const [result] = await applicationsCollection().aggregate<{
      items: Array<SellerApplicationDocument & { _user?: { name?: string; email?: string; phone?: string } }>;
      total: Array<{ count: number }>;
    }>(pipeline).toArray();
    return { items: result?.items ?? [], total: result?.total[0]?.count ?? 0 };
  },

  async findAdminById(id: ObjectId) {
    const [application] = await applicationsCollection().aggregate<
      SellerApplicationDocument & { _user?: { name?: string; email?: string; phone?: string } }
    >([
      { $match: { _id: id } },
      {
        $lookup: {
          from: "user",
          localField: "userId",
          foreignField: "_id",
          pipeline: [{ $project: { _id: 0, name: 1, email: 1, phone: 1 } }],
          as: "_user",
        },
      },
      { $unwind: { path: "$_user", preserveNullAndEmptyArrays: true } },
      { $limit: 1 },
    ]).toArray();
    return application ?? null;
  },

  async insert(document: SellerApplicationDocument) {
    const result = await applicationsCollection().insertOne(document);
    return { ...document, _id: result.insertedId };
  },

  async updateById(
    id: ObjectId,
    fields: Partial<SellerApplicationDocument>,
  ) {
    await applicationsCollection().updateOne({ _id: id }, { $set: fields });
    return applicationsCollection().findOne({ _id: id });
  },

  reviewPendingById(
    id: ObjectId,
    fields: Partial<SellerApplicationDocument>,
  ) {
    return applicationsCollection().findOneAndUpdate(
      { _id: id, status: "pending" },
      { $set: fields },
      { returnDocument: "after" },
    );
  },

  findUserById(userId: ObjectId) {
    return usersCollection().findOne({ _id: userId });
  },

  updateUserSellerFields(
    userId: ObjectId,
    fields: { role?: string; sellerStatus?: string },
  ) {
    return usersCollection().updateOne(
      { _id: userId },
      { $set: { ...fields, updatedAt: new Date() } },
    );
  },
};

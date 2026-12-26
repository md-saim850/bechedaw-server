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

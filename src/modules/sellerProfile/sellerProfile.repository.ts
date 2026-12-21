import type { ObjectId } from "mongodb";
import { db } from "../../config/database.js";
import type {
  SellerProfileApplicationDocument,
  SellerProfileBusinessUpdate,
  SellerProfilePersonalUpdate,
  SellerProfileUserDocument,
} from "./sellerProfile.types.js";

const usersCollection = () =>
  db.collection<SellerProfileUserDocument>("user");
const applicationsCollection = () =>
  db.collection<SellerProfileApplicationDocument>("sellerApplications");

export const sellerProfileRepository = {
  findUserById(userId: ObjectId) {
    return usersCollection().findOne({ _id: userId });
  },

  findApplicationByUserId(userId: ObjectId) {
    return applicationsCollection().findOne({ userId });
  },

  async updateUserProfile(
    userId: ObjectId,
    fields: SellerProfilePersonalUpdate,
  ) {
    const update: Record<string, unknown> = { updatedAt: new Date() };
    // Only explicitly allow-listed personal fields are ever written, so
    // unrelated Better Auth fields stay untouched.
    if (fields.name !== undefined) update.name = fields.name;
    if (fields.image !== undefined) update.image = fields.image;
    if (fields.phone !== undefined) update.phone = fields.phone;
    if (fields.address !== undefined) update.address = fields.address;

    if (Object.keys(update).length === 1) {
      return usersCollection().findOne({ _id: userId });
    }

    await usersCollection().updateOne({ _id: userId }, { $set: update });
    return usersCollection().findOne({ _id: userId });
  },

  async updateBusinessProfile(
    applicationId: ObjectId,
    fields: SellerProfileBusinessUpdate,
  ) {
    const update: Record<string, unknown> = { updatedAt: new Date() };
    // Application status, verification documents and ownership cannot be
    // changed through the seller profile endpoint.
    if (fields.businessName !== undefined) update.businessName = fields.businessName;
    if (fields.description !== undefined) update.description = fields.description;
    if (fields.phone !== undefined) update.phone = fields.phone;
    if (fields.address !== undefined) update.address = fields.address;

    if (Object.keys(update).length === 1) {
      return applicationsCollection().findOne({ _id: applicationId });
    }

    await applicationsCollection().updateOne(
      { _id: applicationId },
      { $set: update },
    );
    return applicationsCollection().findOne({ _id: applicationId });
  },
};

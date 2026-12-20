import type { ObjectId } from "mongodb";
import { db } from "../../config/database.js";
import type {
  ProfileUpdateFields,
  UserProfileDocument,
} from "./users.types.js";

const usersCollection = () => db.collection<UserProfileDocument>("user");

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
};

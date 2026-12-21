import { db } from "../../config/database.js";
import type { Filter, Document } from "mongodb";

export const listingRepository = {
  findPublic(
    filter: Filter<Document>,
    sort: Record<string, 1 | -1>,
    skip: number,
    limit: number,
  ) {
    return db
      .collection("listings")
      .find({ ...filter, status: "approved", isDeleted: { $ne: true } })
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .toArray();
  },
  findById(id: string) {
    return db
      .collection("listings")
      .findOne({
        _id: id as never,
        status: "approved",
        isDeleted: { $ne: true },
      });
  },
};

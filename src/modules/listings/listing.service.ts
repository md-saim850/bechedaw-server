import { db } from "../../config/database.js";
import { listingRepository } from "./listing.repository.js";
import { type Filter, type Document, ObjectId } from "mongodb";

export async function browseListings(query: Record<string, unknown>) {

  const filter: Record<string, unknown> = {};

  if (query.q)
    filter.$or = [
      { title: { $regex: String(query.q), $options: "i" } },
      { description: { $regex: String(query.q), $options: "i" } },
    ];

  if (query.categoryId) filter.categoryId = String(query.categoryId);

  if (query.condition) filter.condition = String(query.condition);

  if (query.location)
    filter.location = { $regex: String(query.location), $options: "i" };

  const min = Number(query.minPrice), max = Number(query.maxPrice);

  if (Number.isFinite(min) || Number.isFinite(max))
    filter.price = {
      ...(Number.isFinite(min) ? { $gte: min } : {}),
      ...(Number.isFinite(max) ? { $lte: max } : {}),
    };

  const sortKey = String(query.sort || "newest");

  const sort: Record<string, 1 | -1> =
    sortKey === "price-asc"
      ? { price: 1 as const }
      : sortKey === "price-desc"
        ? { price: -1 as const }
        : sortKey === "popular"
          ? { views: -1 as const }
          : { createdAt: -1 as const };

  const page = Math.max(1, Number(query.page) || 1), limit = Math.min(40, Math.max(1, Number(query.limit) || 12));

  const items = await listingRepository.findPublic(
    filter as Filter<Document>,
    sort,
    (page - 1) * limit,
    limit,
  );
  
  return { items, page, limit };
}

export const browseListing = async (id: string | string[]) => {
  try {
    if (Array.isArray(id)) {
      id = id[0];
    }

    if (!ObjectId.isValid(id)) {
      throw new Error("Invalid listing ID");
    }

    const result = await db
      .collection("listings")
      .findOne({
        _id: new ObjectId(id),
        status: "approved",
        isDeleted: { $ne: true },
      });

    if (!result) {
      throw new Error("Listing not found");
    }

    return result;
  } catch (error) {
    throw error;
  }
};
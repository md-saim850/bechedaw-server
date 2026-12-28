import { ObjectId, type Document, type Filter } from "mongodb";
import { db } from "../../config/database.js";
import {
  categoriesCollection,
  type CategoryDocument,
  type CategoryListDocument,
  type CategoryUpdateFields,
} from "./category.model.js";

const listingsCollection = () => db.collection("listings");

const ACTIVE_LISTING_FILTER = {
  isDeleted: { $ne: true },
  status: { $ne: "deleted" },
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildCategoryFilter(params: {
  search: string;
  isActive?: boolean;
}): Filter<CategoryDocument> {
  const filter: Filter<CategoryDocument> = {};

  if (params.isActive === true) {
    filter.isActive = { $ne: false };
  } else if (params.isActive === false) {
    filter.isActive = false;
  }

  if (params.search) {
    const pattern = escapeRegex(params.search);
    filter.$or = [
      { name: { $regex: pattern, $options: "i" } },
      { slug: { $regex: pattern, $options: "i" } },
      { description: { $regex: pattern, $options: "i" } },
    ];
  }

  return filter;
}

export const categoryRepository = {
  findActive() {
    return categoriesCollection()
      .find({ isActive: { $ne: false } })
      .sort({ name: 1, _id: 1 })
      .toArray();
  },

  findActiveById(categoryId: ObjectId) {
    return categoriesCollection().findOne({
      _id: categoryId,
      isActive: { $ne: false },
    });
  },

  findActiveBySlug(slug: string) {
    return categoriesCollection().findOne({
      slug,
      isActive: { $ne: false },
    });
  },

  async findCategories(params: {
    search: string;
    isActive?: boolean;
    skip: number;
    limit: number;
  }): Promise<CategoryListDocument> {
    const filter = buildCategoryFilter(params);

    const [items, total] = await Promise.all([
      categoriesCollection()
        .find(filter)
        .sort({ name: 1, _id: 1 })
        .skip(params.skip)
        .limit(params.limit)
        .toArray(),
      categoriesCollection().countDocuments(filter),
    ]);

    return { items, total };
  },

  findById(categoryId: ObjectId) {
    return categoriesCollection().findOne({ _id: categoryId });
  },

  findByName(name: string, excludeId?: ObjectId) {
    const filter: Filter<CategoryDocument> = {
      name: {
        $regex: `^${escapeRegex(name)}$`,
        $options: "i",
      },
    };
    if (excludeId) {
      filter._id = { $ne: excludeId };
    }
    return categoriesCollection().findOne(filter);
  },

  findBySlug(slug: string, excludeId?: ObjectId) {
    const filter: Filter<CategoryDocument> = { slug };
    if (excludeId) {
      filter._id = { $ne: excludeId };
    }
    return categoriesCollection().findOne(filter);
  },

  insertCategory(category: CategoryDocument) {
    return categoriesCollection()
      .insertOne(category)
      .then(() => category);
  },

  updateCategory(categoryId: ObjectId, fields: CategoryUpdateFields) {
    return categoriesCollection().findOneAndUpdate(
      { _id: categoryId },
      { $set: fields },
      { returnDocument: "after" },
    );
  },

  async deleteCategory(categoryId: ObjectId): Promise<boolean> {
    const result = await categoriesCollection().deleteOne({ _id: categoryId });
    return result.deletedCount > 0;
  },

  async getListingCounts(): Promise<Record<string, number>> {
    const rows = await listingsCollection()
      .aggregate<{ _id: string; count: number }>([
        {
          $match: {
            ...ACTIVE_LISTING_FILTER,
            categoryId: { $exists: true, $ne: null },
          },
        },
        {
          $group: {
            _id: { $toLower: { $toString: "$categoryId" } },
            count: { $sum: 1 },
          },
        },
      ])
      .toArray();

    const counts: Record<string, number> = {};
    for (const row of rows) {
      if (typeof row._id === "string" && row._id) {
        counts[row._id] = Number(row.count) || 0;
      }
    }
    return counts;
  },

  async countListingsForCategory(
    referenceKeys: string[],
    options: { includeDeleted?: boolean } = {},
  ): Promise<number> {
    if (referenceKeys.length === 0) return 0;

    const match: Filter<Document> = {
      categoryId: { $exists: true, $ne: null },
    };
    if (!options.includeDeleted) {
      Object.assign(match, ACTIVE_LISTING_FILTER);
    }

    const lowercaseKeys = [
      ...new Set(referenceKeys.map((key) => key.toLowerCase())),
    ];

    const [result] = await listingsCollection()
      .aggregate<{ count: number }>([
        { $match: match },
        {
          $match: {
            $expr: {
              $in: [
                {
                  $toLower: {
                    $toString: { $ifNull: ["$categoryId", ""] },
                  },
                },
                lowercaseKeys,
              ],
            },
          },
        },
        { $count: "count" },
      ])
      .toArray();

    return Number(result?.count) || 0;
  },
};

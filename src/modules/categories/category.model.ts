import { ObjectId, type Document, type Filter } from "mongodb";
import { db } from "../../config/database.js";

export interface CategoryDocument {
  _id: ObjectId;
  name: string;
  slug: string;
  description?: string;
  image?: string | null;
  icon?: string | null;
  isActive?: boolean;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface CategoryDTO {
  _id: string;
  name: string;
  slug: string;
  description: string;
  image: string | null;
  icon: string | null;
  isActive: boolean;
  listingCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryPaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface CategoryListDocument {
  items: CategoryDocument[];
  total: number;
}

export type CategoryUpdateFields = {
  name?: string;
  slug?: string;
  description?: string;
  image?: string | null;
  icon?: string | null;
  isActive?: boolean;
  updatedAt: Date;
};

export interface DeleteCategoryResult {
  _id: string;
  deleted: true;
}

export const categoriesCollection = () =>
  db.collection<CategoryDocument>("categories");

export function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function slugify(value: string): string {
  return normalizeText(value)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

export function normalizeSlug(value: string): string {
  return slugify(value);
}

export function toIsoString(value: Date | string | undefined | null): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

export function getCategoryIdString(category: {
  _id: ObjectId | string;
}): string {
  return category._id instanceof ObjectId
    ? category._id.toHexString()
    : String(category._id);
}

/**
 * Listings have historically stored `categoryId` as a string or ObjectId and
 * used legacy ids such as `cat-electronics`. Build every sensible reference
 * key so filtering, counting and deletion guards cover both formats.
 */
export function buildCategoryReferenceKeys(
  category: Pick<CategoryDocument, "_id" | "name"> & { slug?: string },
): string[] {
  const keys = new Set<string>();
  const id = getCategoryIdString(category).toLowerCase();
  const name = normalizeText(category.name).toLowerCase();
  const slug =
    normalizeText(category.slug).toLowerCase() || slugify(name);

  if (id) keys.add(id);
  if (name) keys.add(name);
  if (slug) {
    keys.add(slug);
    keys.add(`cat-${slug}`);
    keys.add(`cat-${slug.replace(/-/g, "_")}`);
  }

  return [...keys];
}

export function deriveCategorySlugFromReference(reference: string): string {
  const cleaned = normalizeText(reference)
    .toLowerCase()
    .replace(/^cat-/i, "")
    .replace(/_/g, "-");
  return slugify(cleaned);
}

export function serializeCategory(
  category: CategoryDocument,
  listingCount = 0,
): CategoryDTO {
  const name = normalizeText(category.name) || "Untitled category";
  const slug = normalizeText(category.slug) || slugify(name);

  return {
    _id: getCategoryIdString(category),
    name,
    slug,
    description: normalizeText(category.description),
    image: normalizeText(category.image) || null,
    icon: normalizeText(category.icon) || null,
    isActive: category.isActive !== false,
    listingCount: Math.max(0, Math.trunc(listingCount)),
    createdAt: toIsoString(category.createdAt),
    updatedAt: toIsoString(category.updatedAt),
  };
}

let categoryIndexesPromise: Promise<void> | null = null;

export function ensureCategoryIndexes(): Promise<void> {
  if (!categoryIndexesPromise) {
    categoryIndexesPromise = (async () => {
      const collection = categoriesCollection();

      // Backfill slugs for records created before the slug field existed.
      const missingSlugs = await collection
        .find({
          $or: [
            { slug: { $exists: false } },
            { slug: null },
            { slug: "" },
          ],
        } as Filter<Document>)
        .toArray();

      for (const category of missingSlugs) {
        const base = slugify(category.name) || getCategoryIdString(category);
        let candidate = base;
        let suffix = 1;

        while (
          await collection.findOne({
            slug: candidate,
            _id: { $ne: category._id },
          })
        ) {
          candidate = `${base}-${suffix}`;
          suffix += 1;
        }

        await collection.updateOne(
          { _id: category._id },
          { $set: { slug: candidate, updatedAt: new Date() } },
        );
      }

      await Promise.all([
        collection.createIndex(
          { name: 1 },
          {
            name: "uniq_category_name_ci",
            unique: true,
            collation: { locale: "en", strength: 2 },
          },
        ),
        collection.createIndex(
          { slug: 1 },
          { name: "uniq_category_slug", unique: true },
        ),
      ]);
    })().catch((error: unknown) => {
      categoryIndexesPromise = null;
      console.error("Unable to ensure category indexes", error);
    });
  }

  return categoryIndexesPromise;
}

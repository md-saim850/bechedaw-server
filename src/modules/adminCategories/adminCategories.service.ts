import { ObjectId } from "mongodb";
import {
  adminCategoriesRepository,
  ensureCategoryIndexes,
} from "./adminCategories.repository.js";
import {
  createAdminCategorySchema,
  updateAdminCategorySchema,
  updateAdminCategoryStatusSchema,
} from "./adminCategories.validation.js";
import type {
  AdminCategoriesMeta,
  AdminCategory,
  AdminCategoryDocument,
  AdminCategoryUpdateFields,
  DeleteAdminCategoryResult,
} from "./adminCategories.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;
const MAX_SEARCH_LENGTH = 120;
const DUPLICATE_NAME_MESSAGE = "A category with this name already exists";

export class AdminCategoriesError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminCategoriesError";
    this.status = status;
  }
}

function parseObjectId(value: string, fieldName: string): ObjectId {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new AdminCategoriesError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(value);
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function toIsoString(value: Date | string | undefined | null): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function parsePagination(query: { page?: unknown; limit?: unknown }): {
  page: number;
  limit: number;
} {
  const parseValue = (
    raw: unknown,
    fallback: number,
    min: number,
    max: number,
    name: string,
  ) => {
    if (raw === undefined || raw === null || raw === "") return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < min) {
      throw new AdminCategoriesError(400, `Invalid ${name} parameter`);
    }
    return Math.min(max, parsed);
  };

  return {
    page: parseValue(
      query.page,
      DEFAULT_PAGE,
      1,
      Number.MAX_SAFE_INTEGER,
      "page",
    ),
    limit: parseValue(query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT, "limit"),
  };
}

function buildMeta(page: number, limit: number, total: number): AdminCategoriesMeta {
  const totalPages = total > 0 ? Math.ceil(total / limit) : 0;
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: total > 0 && page < totalPages,
    hasPreviousPage: total > 0 && page > 1,
  };
}

function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Listings have historically stored `categoryId` as a string or ObjectId.
 * Match every sensible representation so counts and the deletion guard also
 * cover the legacy catalog ids such as `cat-electronics`.
 */
function buildReferenceKeys(category: Pick<AdminCategoryDocument, "_id" | "name">) {
  const keys = new Set<string>();
  const id = category._id.toHexString().toLowerCase();
  const name = normalizeText(category.name).toLowerCase();

  keys.add(id);
  if (name) {
    keys.add(name);
    const slug = slugify(name);
    if (slug) {
      keys.add(slug);
      keys.add(`cat-${slug}`);
      keys.add(`cat-${slug.replace(/-/g, "_")}`);
    }
  }

  return [...keys];
}

function countFromMap(
  category: Pick<AdminCategoryDocument, "_id" | "name">,
  counts: Record<string, number>,
): number {
  let total = 0;
  for (const key of new Set(buildReferenceKeys(category))) {
    total += counts[key] ?? 0;
  }
  return total;
}

function serializeCategory(
  category: AdminCategoryDocument,
  listingCount: number,
): AdminCategory {
  return {
    _id: category._id.toHexString(),
    name: normalizeText(category.name) || "Untitled category",
    description: normalizeText(category.description),
    image: normalizeText(category.image) || null,
    isActive: category.isActive !== false,
    listingCount: Math.max(0, Math.trunc(listingCount)),
    createdAt: toIsoString(category.createdAt),
    updatedAt: toIsoString(category.updatedAt),
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === 11000,
  );
}

async function assertUniqueName(name: string, excludeId?: ObjectId) {
  const existing = await adminCategoriesRepository.findByName(name, excludeId);
  if (existing) {
    throw new AdminCategoriesError(409, DUPLICATE_NAME_MESSAGE);
  }
}

async function getSerializedCategory(
  category: AdminCategoryDocument,
): Promise<AdminCategory> {
  const listingCount = await adminCategoriesRepository.countListingsForCategory(
    buildReferenceKeys(category),
  );
  return serializeCategory(category, listingCount);
}

export async function listAdminCategories(query: {
  q?: unknown;
  status?: unknown;
  page?: unknown;
  limit?: unknown;
} = {}): Promise<{ items: AdminCategory[]; meta: AdminCategoriesMeta }> {
  const { page, limit } = parsePagination(query);
  const search =
    typeof query.q === "string"
      ? query.q.trim().slice(0, MAX_SEARCH_LENGTH)
      : "";

  const rawStatus =
    typeof query.status === "string" ? query.status.trim().toLowerCase() : "";
  let isActive: boolean | undefined;
  if (rawStatus && rawStatus !== "all") {
    if (rawStatus === "active") {
      isActive = true;
    } else if (rawStatus === "inactive") {
      isActive = false;
    } else {
      throw new AdminCategoriesError(400, "Invalid category status filter");
    }
  }

  const [result, counts] = await Promise.all([
    adminCategoriesRepository.findCategories({
      search,
      isActive,
      skip: (page - 1) * limit,
      limit,
    }),
    adminCategoriesRepository.getListingCounts(),
  ]);

  return {
    items: result.items.map((category) =>
      serializeCategory(category, countFromMap(category, counts)),
    ),
    meta: buildMeta(page, limit, result.total),
  };
}

export async function getAdminCategory(
  categoryId: string,
): Promise<AdminCategory> {
  const objectId = parseObjectId(categoryId, "category id");
  const category = await adminCategoriesRepository.findById(objectId);
  if (!category) {
    throw new AdminCategoriesError(404, "Category not found");
  }
  return getSerializedCategory(category);
}

export async function createAdminCategory(
  input: unknown,
): Promise<AdminCategory> {
  const parsed = createAdminCategorySchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new AdminCategoriesError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid category details",
    );
  }

  const name = normalizeText(parsed.data.name);
  await ensureCategoryIndexes();
  await assertUniqueName(name);

  const now = new Date();
  const category: AdminCategoryDocument = {
    _id: new ObjectId(),
    name,
    description: normalizeText(parsed.data.description),
    image: parsed.data.image ?? null,
    isActive: parsed.data.isActive,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const created = await adminCategoriesRepository.insertCategory(category);
    return serializeCategory(created, 0);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AdminCategoriesError(409, DUPLICATE_NAME_MESSAGE);
    }
    throw error;
  }
}

export async function updateAdminCategory(
  categoryId: string,
  input: unknown,
): Promise<AdminCategory> {
  const parsed = updateAdminCategorySchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new AdminCategoriesError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid category details",
    );
  }

  const objectId = parseObjectId(categoryId, "category id");
  const existing = await adminCategoriesRepository.findById(objectId);
  if (!existing) {
    throw new AdminCategoriesError(404, "Category not found");
  }

  const updates: AdminCategoryUpdateFields = {
    updatedAt: new Date(),
  };

  if (parsed.data.name !== undefined) {
    const name = normalizeText(parsed.data.name);
    await ensureCategoryIndexes();
    await assertUniqueName(name, objectId);
    updates.name = name;
  }
  if (parsed.data.description !== undefined) {
    updates.description = normalizeText(parsed.data.description);
  }
  if (parsed.data.image !== undefined) {
    updates.image = parsed.data.image;
  }
  if (parsed.data.isActive !== undefined) {
    updates.isActive = parsed.data.isActive;
  }

  try {
    const updated = await adminCategoriesRepository.updateCategory(
      objectId,
      updates,
    );
    if (!updated) {
      throw new AdminCategoriesError(404, "Category not found");
    }
    return getSerializedCategory(updated);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AdminCategoriesError(409, DUPLICATE_NAME_MESSAGE);
    }
    throw error;
  }
}

export async function updateAdminCategoryStatus(
  categoryId: string,
  input: unknown,
): Promise<AdminCategory> {
  const parsed = updateAdminCategoryStatusSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new AdminCategoriesError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid category status",
    );
  }

  const objectId = parseObjectId(categoryId, "category id");
  const existing = await adminCategoriesRepository.findById(objectId);
  if (!existing) {
    throw new AdminCategoriesError(404, "Category not found");
  }

  if ((existing.isActive !== false) === parsed.data.isActive) {
    return getSerializedCategory(existing);
  }

  const updated = await adminCategoriesRepository.updateCategory(objectId, {
    isActive: parsed.data.isActive,
    updatedAt: new Date(),
  });
  if (!updated) {
    throw new AdminCategoriesError(404, "Category not found");
  }
  return getSerializedCategory(updated);
}

export async function deleteAdminCategory(
  categoryId: string,
): Promise<DeleteAdminCategoryResult> {
  const objectId = parseObjectId(categoryId, "category id");
  const existing = await adminCategoriesRepository.findById(objectId);
  if (!existing) {
    throw new AdminCategoriesError(404, "Category not found");
  }

  const listingCount = await adminCategoriesRepository.countListingsForCategory(
    buildReferenceKeys(existing),
    { includeDeleted: true },
  );
  if (listingCount > 0) {
    throw new AdminCategoriesError(
      409,
      `Cannot delete this category because ${listingCount} ${
        listingCount === 1 ? "listing is" : "listings are"
      } attached to it`,
    );
  }

  const deleted = await adminCategoriesRepository.deleteCategory(objectId);
  if (!deleted) {
    throw new AdminCategoriesError(404, "Category not found");
  }

  return { _id: objectId.toHexString(), deleted: true };
}

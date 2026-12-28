import { ObjectId } from "mongodb";
import {
  buildCategoryReferenceKeys,
  ensureCategoryIndexes,
  normalizeText,
  serializeCategory,
  slugify,
  type CategoryDocument,
  type CategoryDTO,
  type CategoryPaginationMeta,
  type CategoryUpdateFields,
  type DeleteCategoryResult,
} from "./category.model.js";
import { categoryRepository } from "./category.repository.js";
import {
  createCategorySchema,
  updateCategorySchema,
  updateCategoryStatusSchema,
} from "./category.validation.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;
const MAX_SEARCH_LENGTH = 120;
const DUPLICATE_NAME_MESSAGE = "A category with this name already exists";
const DUPLICATE_SLUG_MESSAGE = "A category with this slug already exists";

export class CategoryError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "CategoryError";
    this.status = status;
  }
}

function parseObjectId(value: string, fieldName: string): ObjectId {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new CategoryError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(value);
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
      throw new CategoryError(400, `Invalid ${name} parameter`);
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

function buildMeta(
  page: number,
  limit: number,
  total: number,
): CategoryPaginationMeta {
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

function countFromMap(
  category: Pick<CategoryDocument, "_id" | "name"> & { slug?: string },
  counts: Record<string, number>,
): number {
  let total = 0;
  for (const key of new Set(buildCategoryReferenceKeys(category))) {
    total += counts[key.toLowerCase()] ?? 0;
  }
  return total;
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === 11000,
  );
}

function duplicateConflictMessage(error: unknown): string {
  if (error && typeof error === "object") {
    const keyPattern = (error as { keyPattern?: Record<string, unknown> })
      .keyPattern;
    if (keyPattern && "slug" in keyPattern) return DUPLICATE_SLUG_MESSAGE;
    if (keyPattern && "name" in keyPattern) return DUPLICATE_NAME_MESSAGE;
    const message = String((error as { message?: unknown }).message ?? "");
    if (message.includes("slug")) return DUPLICATE_SLUG_MESSAGE;
    if (message.includes("name")) return DUPLICATE_NAME_MESSAGE;
  }
  return "Category already exists";
}

export function isDatabaseUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = String((error as { name?: unknown }).name ?? "");
  return [
    "MongoServerSelectionError",
    "MongoNetworkError",
    "MongoNetworkTimeoutError",
    "MongoTopologyClosedError",
    "MongoNotConnectedError",
  ].includes(name);
}

async function assertUniqueName(name: string, excludeId?: ObjectId) {
  const existing = await categoryRepository.findByName(name, excludeId);
  if (existing) {
    throw new CategoryError(409, DUPLICATE_NAME_MESSAGE);
  }
}

async function assertUniqueSlug(slug: string, excludeId?: ObjectId) {
  const existing = await categoryRepository.findBySlug(slug, excludeId);
  if (existing) {
    throw new CategoryError(409, DUPLICATE_SLUG_MESSAGE);
  }
}

async function getSerializedCategory(
  category: CategoryDocument,
): Promise<CategoryDTO> {
  const listingCount = await categoryRepository.countListingsForCategory(
    buildCategoryReferenceKeys(category),
  );
  return serializeCategory(category, listingCount);
}

export async function listPublicCategories(): Promise<CategoryDTO[]> {
  const [categories, counts] = await Promise.all([
    categoryRepository.findActive(),
    categoryRepository.getListingCounts(),
  ]);

  return categories.map((category) =>
    serializeCategory(category, countFromMap(category, counts)),
  );
}

export async function getPublicCategoryById(
  categoryId: string,
): Promise<CategoryDTO> {
  const objectId = parseObjectId(categoryId, "category id");
  const category = await categoryRepository.findActiveById(objectId);
  if (!category) {
    throw new CategoryError(404, "Category not found");
  }
  return getSerializedCategory(category);
}

export async function getPublicCategoryBySlug(
  slug: string,
): Promise<CategoryDTO> {
  const normalizedSlug = normalizeText(slug).toLowerCase();
  if (!normalizedSlug) {
    throw new CategoryError(400, "Invalid category slug");
  }
  const category = await categoryRepository.findActiveBySlug(normalizedSlug);
  if (!category) {
    throw new CategoryError(404, "Category not found");
  }
  return getSerializedCategory(category);
}

export async function listAdminCategories(
  query: {
    q?: unknown;
    status?: unknown;
    page?: unknown;
    limit?: unknown;
  } = {},
): Promise<{ items: CategoryDTO[]; meta: CategoryPaginationMeta }> {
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
      throw new CategoryError(400, "Invalid category status filter");
    }
  }

  const [result, counts] = await Promise.all([
    categoryRepository.findCategories({
      search,
      isActive,
      skip: (page - 1) * limit,
      limit,
    }),
    categoryRepository.getListingCounts(),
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
): Promise<CategoryDTO> {
  const objectId = parseObjectId(categoryId, "category id");
  const category = await categoryRepository.findById(objectId);
  if (!category) {
    throw new CategoryError(404, "Category not found");
  }
  return getSerializedCategory(category);
}

export async function createCategory(input: unknown): Promise<CategoryDTO> {
  const parsed = createCategorySchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new CategoryError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid category details",
    );
  }

  const name = normalizeText(parsed.data.name);
  const slug = parsed.data.slug ?? slugify(name);
  if (!slug) {
    throw new CategoryError(400, "Category slug is required");
  }

  await ensureCategoryIndexes();
  await assertUniqueName(name);
  await assertUniqueSlug(slug);

  const now = new Date();
  const category: CategoryDocument = {
    _id: new ObjectId(),
    name,
    slug,
    description: normalizeText(parsed.data.description),
    image: parsed.data.image ?? null,
    icon: parsed.data.icon ?? null,
    isActive: parsed.data.isActive,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const created = await categoryRepository.insertCategory(category);
    return serializeCategory(created, 0);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new CategoryError(409, duplicateConflictMessage(error));
    }
    throw error;
  }
}

export async function updateCategory(
  categoryId: string,
  input: unknown,
): Promise<CategoryDTO> {
  const parsed = updateCategorySchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new CategoryError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid category details",
    );
  }

  const objectId = parseObjectId(categoryId, "category id");
  const existing = await categoryRepository.findById(objectId);
  if (!existing) {
    throw new CategoryError(404, "Category not found");
  }

  const updates: CategoryUpdateFields = {
    updatedAt: new Date(),
  };

  let nameChanged = false;
  if (parsed.data.name !== undefined) {
    const name = normalizeText(parsed.data.name);
    await ensureCategoryIndexes();
    await assertUniqueName(name, objectId);
    updates.name = name;
    nameChanged = normalizeText(existing.name) !== name;
  }

  if (parsed.data.slug !== undefined) {
    const slug = parsed.data.slug;
    await ensureCategoryIndexes();
    await assertUniqueSlug(slug, objectId);
    updates.slug = slug;
  } else if (nameChanged && parsed.data.name !== undefined) {
    const nextSlug = slugify(parsed.data.name);
    if (nextSlug) {
      await ensureCategoryIndexes();
      await assertUniqueSlug(nextSlug, objectId);
      updates.slug = nextSlug;
    }
  }

  if (parsed.data.description !== undefined) {
    updates.description = normalizeText(parsed.data.description);
  }
  if (parsed.data.image !== undefined) {
    updates.image = parsed.data.image ?? null;
  }
  if (parsed.data.icon !== undefined) {
    updates.icon = parsed.data.icon ?? null;
  }
  if (parsed.data.isActive !== undefined) {
    updates.isActive = parsed.data.isActive;
  }

  try {
    const updated = await categoryRepository.updateCategory(objectId, updates);
    if (!updated) {
      throw new CategoryError(404, "Category not found");
    }
    return getSerializedCategory(updated);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new CategoryError(409, duplicateConflictMessage(error));
    }
    throw error;
  }
}

export async function updateCategoryStatus(
  categoryId: string,
  input: unknown,
): Promise<CategoryDTO> {
  const parsed = updateCategoryStatusSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new CategoryError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid category status",
    );
  }

  const objectId = parseObjectId(categoryId, "category id");
  const existing = await categoryRepository.findById(objectId);
  if (!existing) {
    throw new CategoryError(404, "Category not found");
  }

  if ((existing.isActive !== false) === parsed.data.isActive) {
    return getSerializedCategory(existing);
  }

  const updated = await categoryRepository.updateCategory(objectId, {
    isActive: parsed.data.isActive,
    updatedAt: new Date(),
  });
  if (!updated) {
    throw new CategoryError(404, "Category not found");
  }
  return getSerializedCategory(updated);
}

export async function deleteCategory(
  categoryId: string,
): Promise<DeleteCategoryResult> {
  const objectId = parseObjectId(categoryId, "category id");
  const existing = await categoryRepository.findById(objectId);
  if (!existing) {
    throw new CategoryError(404, "Category not found");
  }

  const listingCount = await categoryRepository.countListingsForCategory(
    buildCategoryReferenceKeys(existing),
    { includeDeleted: true },
  );
  if (listingCount > 0) {
    throw new CategoryError(
      409,
      `Cannot delete this category because ${listingCount} ${
        listingCount === 1 ? "listing is" : "listings are"
      } attached to it`,
    );
  }

  const deleted = await categoryRepository.deleteCategory(objectId);
  if (!deleted) {
    throw new CategoryError(404, "Category not found");
  }

  return { _id: objectId.toHexString(), deleted: true };
}

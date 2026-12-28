import { ObjectId } from "mongodb";
import { z } from "zod";
import { sellerListingRepository } from "./sellerListing.repository.js";
import { slugify } from "../categories/category.model.js";
import type {
  CreateSellerListingInput,
  DeleteSellerListingResult,
  ListingCategoryOption,
  ListingDocument,
  SellerIdCandidate,
  SellerListingCondition,
  SellerListingDetail,
  SellerListingQuery,
  SellerListingsResult,
  SellerListingSort,
  SellerListingStatus,
  SellerListingSummary,
  UpdateSellerListingInput,
} from "./sellerListing.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const MAX_LISTING_IMAGES = 6;

const SUPPORTED_CONDITIONS = new Set<SellerListingCondition>([
  "new",
  "like-new",
  "used",
  "refurbished",
]);

const createListingSchema = z.object({
  title: z
    .string({ required_error: "Product title is required" })
    .trim()
    .min(1, "Product title is required")
    .max(120, "Product title must be 120 characters or fewer"),
  description: z
    .string({ required_error: "Description is required" })
    .trim()
    .min(1, "Description is required")
    .max(5000, "Description must be 5000 characters or fewer"),
  categoryId: z
    .string({ required_error: "Category is required" })
    .trim()
    .min(1, "Category is required")
    .max(120, "Category is invalid"),
  condition: z
    .string({ required_error: "Condition is required" })
    .trim()
    .refine(
      (value) => SUPPORTED_CONDITIONS.has(value as SellerListingCondition),
      "Please select a valid condition",
    ),
  price: z.coerce
    .number({ invalid_type_error: "Price is required" })
    .finite("Enter a valid price")
    .positive("Price must be greater than zero")
    .max(Number.MAX_SAFE_INTEGER, "Price is too large"),
  location: z
    .string({ required_error: "Location is required" })
    .trim()
    .min(1, "Location is required")
    .max(200, "Location must be 200 characters or fewer"),
  images: z
    .array(
      z
        .string()
        .trim()
        .url("Each image must be a valid URL")
        .max(1000, "Image URL is too long")
        .refine(
          (value) => /^https?:\/\//i.test(value),
          "Image URLs must start with http or https",
        ),
      { required_error: "At least one product image is required" },
    )
    .min(1, "At least one product image is required")
    .max(MAX_LISTING_IMAGES, `You can upload up to ${MAX_LISTING_IMAGES} images`),
});

const updateListingSchema = createListingSchema.partial();

const EDITABLE_LISTING_FIELDS = [
  "title",
  "description",
  "categoryId",
  "condition",
  "price",
  "location",
  "images",
] as const;

type EditableListingField = (typeof EDITABLE_LISTING_FIELDS)[number];

const SUPPORTED_STATUSES = new Set<SellerListingStatus>([
  "pending",
  "approved",
  "rejected",
  "active",
  "sold",
  "reserved",
]);

const SORT_OPTIONS: Record<SellerListingSort, Record<string, 1 | -1>> = {
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  "price-asc": { price: 1, createdAt: -1 },
  "price-desc": { price: -1, createdAt: -1 },
};

export class SellerListingError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SellerListingError";
    this.status = status;
  }
}

function getSellerIdCandidates(userId: string) {
  if (!OBJECT_ID_PATTERN.test(userId)) {
    throw new SellerListingError(400, "Invalid seller id");
  }

  const objectId = new ObjectId(userId);
  const candidates: SellerIdCandidate[] = [userId, objectId];
  return candidates;
}

function readQueryValue(value: unknown): string {
  if (Array.isArray(value)) return readQueryValue(value[0]);
  if (typeof value === "string") return value;
  return "";
}

function parsePositiveInteger(
  value: unknown,
  fallback: number,
  max: number,
): number {
  const parsed = Number(readQueryValue(value));
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(max, Math.floor(parsed));
}

function parseListingId(id: string): ObjectId {
  if (!OBJECT_ID_PATTERN.test(id)) {
    throw new SellerListingError(400, "Invalid listing id");
  }
  return new ObjectId(id);
}

function toIsoString(value: Date | string | undefined | null): string {
  if (!value) return new Date(0).toISOString();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? new Date(0).toISOString()
    : date.toISOString();
}

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getImages(listing: ListingDocument): string[] {
  if (!Array.isArray(listing.images)) return [];
  return listing.images.filter(
    (image): image is string => typeof image === "string" && image.length > 0,
  );
}

function normalizeStatus(status: unknown): SellerListingStatus {
  if (typeof status === "string" && SUPPORTED_STATUSES.has(status as SellerListingStatus)) {
    return status as SellerListingStatus;
  }
  return "pending";
}

function serializeSummary(listing: ListingDocument): SellerListingSummary {
  const images = getImages(listing);
  const ordersCount = Math.max(0, Math.trunc(toNumber(listing.ordersCount)));

  return {
    _id: listing._id.toHexString(),
    title: listing.title?.trim() || "Untitled listing",
    image: images[0] ?? null,
    images,
    price: toNumber(listing.price),
    categoryId: listing.categoryId?.trim() || "",
    condition: listing.condition?.trim() || "",
    location: listing.location?.trim() || "",
    status: normalizeStatus(listing.status),
    views: Math.max(0, Math.trunc(toNumber(listing.views))),
    createdAt: toIsoString(listing.createdAt),
    updatedAt: toIsoString(listing.updatedAt),
    ordersCount,
    hasOrders: ordersCount > 0,
    isActive: listing.isActive !== false,
  };
}

function serializeDetail(
  listing: ListingDocument,
  isEditLocked = false,
): SellerListingDetail {
  return {
    ...serializeSummary(listing),
    description: listing.description?.trim() || "",
    rejectionReason: listing.rejectionReason?.trim() || null,
    isEditLocked,
  };
}

function parseQuery(query: Record<string, unknown>): SellerListingQuery {
  const search = readQueryValue(query.q).trim().slice(0, 120);
  const status = readQueryValue(query.status).trim().toLowerCase();
  const categoryId = readQueryValue(query.categoryId).trim().slice(0, 120);
  const sortKey = (readQueryValue(query.sort).trim() || "newest") as SellerListingSort;

  if (status && status !== "all" && !SUPPORTED_STATUSES.has(status as SellerListingStatus)) {
    throw new SellerListingError(400, "Invalid listing status");
  }

  if (!(sortKey in SORT_OPTIONS)) {
    throw new SellerListingError(400, "Invalid listing sort option");
  }

  return {
    ...(search ? { search } : {}),
    ...(status && status !== "all" ? { status } : {}),
    ...(categoryId ? { categoryId } : {}),
    sort: SORT_OPTIONS[sortKey],
    page: parsePositiveInteger(query.page, 1, 1_000_000),
    limit: parsePositiveInteger(query.limit, 10, 50),
  };
}

function formatCategoryLabel(categoryId: string): string {
  const cleaned = categoryId.replace(/^cat-/i, "");
  const label = cleaned
    .split(/[-_ ]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");

  return label || categoryId;
}

export async function getListingCategories(): Promise<ListingCategoryOption[]> {
  const [categoryIds, managedCategories] = await Promise.all([
    sellerListingRepository.findAllCategoryIds(),
    sellerListingRepository.findActiveCategoryOptions(),
  ]);

  const options = new Map<string, ListingCategoryOption>();
  const coveredReferences = new Set<string>();

  for (const category of managedCategories) {
    options.set(category.value, category);
    const slug = category.slug || slugify(category.label);
    const references = [
      category.value,
      category.label,
      slug,
      `cat-${slug}`,
      `cat-${slug.replace(/-/g, "_")}`,
    ];
    for (const reference of references) {
      if (reference) coveredReferences.add(reference.toLowerCase());
    }
  }

  for (const categoryId of categoryIds) {
    const normalized = categoryId.trim();
    if (!normalized || coveredReferences.has(normalized.toLowerCase())) continue;
    if (!options.has(categoryId)) {
      options.set(categoryId, {
        value: categoryId,
        label: formatCategoryLabel(categoryId),
      });
    }
  }

  return [...options.values()].sort((a, b) =>
    a.label.localeCompare(b.label),
  );
}

function parseCreateInput(rawBody: unknown): CreateSellerListingInput {
  const parsed = createListingSchema.safeParse(rawBody ?? {});

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SellerListingError(400, issue?.message || "Invalid listing data");
  }

  return {
    ...parsed.data,
    condition: parsed.data.condition as SellerListingCondition,
  };
}

export async function createSellerListing(
  userId: string,
  rawBody: unknown,
): Promise<SellerListingDetail> {
  getSellerIdCandidates(userId);
  const sellerAccount = await sellerListingRepository.findSellerAccount(userId);
  if (!sellerAccount || sellerAccount.role !== "seller") {
    throw new SellerListingError(403, "Only approved sellers can create listings");
  }
  if (sellerAccount.isBanned) {
    throw new SellerListingError(403, "Banned accounts cannot create listings");
  }
  const sellerStatus =
    typeof sellerAccount.sellerStatus === "string"
      ? sellerAccount.sellerStatus.trim().toLowerCase()
      : "";
  if (sellerStatus !== "approved") {
    const message =
      sellerStatus === "suspended"
        ? "Suspended sellers cannot create listings"
        : sellerStatus === "pending"
          ? "Seller approval is pending"
          : sellerStatus === "rejected"
            ? "Seller application was rejected"
            : "Only approved sellers can create listings";
    throw new SellerListingError(403, message);
  }

  const input = parseCreateInput(rawBody);
  const now = new Date();

  const listing = await sellerListingRepository.createListing({
    sellerId: userId,
    title: input.title,
    description: input.description,
    images: input.images,
    price: input.price,
    categoryId: input.categoryId,
    condition: input.condition,
    location: input.location,
    status: "pending",
    views: 0,
    isFeatured: false,
    createdAt: now,
    updatedAt: now,
  });

  return serializeDetail({ ...listing, ordersCount: 0 });
}

function parseUpdateInput(rawBody: unknown): UpdateSellerListingInput {
  const parsed = updateListingSchema.safeParse(rawBody ?? {});

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SellerListingError(400, issue?.message || "Invalid listing data");
  }

  const data = parsed.data as {
    title?: string;
    description?: string;
    categoryId?: string;
    condition?: string;
    price?: number;
    location?: string;
    images?: string[];
  };
  const hasEditableField = EDITABLE_LISTING_FIELDS.some(
    (field) => data[field] !== undefined,
  );

  if (!hasEditableField) {
    throw new SellerListingError(400, "No editable listing fields were provided");
  }

  const result: UpdateSellerListingInput = {};
  if (data.title !== undefined) result.title = data.title;
  if (data.description !== undefined) result.description = data.description;
  if (data.categoryId !== undefined) result.categoryId = data.categoryId;
  if (data.condition !== undefined) {
    result.condition = data.condition as SellerListingCondition;
  }
  if (data.price !== undefined) result.price = data.price;
  if (data.location !== undefined) result.location = data.location;
  if (data.images !== undefined) result.images = data.images;
  return result;
}

function getExistingListingField(
  listing: ListingDocument,
  field: EditableListingField,
): unknown {
  switch (field) {
    case "title":
      return listing.title?.trim() || "";
    case "description":
      return listing.description?.trim() || "";
    case "categoryId":
      return listing.categoryId?.trim() || "";
    case "condition":
      return listing.condition?.trim() || "";
    case "price":
      return toNumber(listing.price);
    case "location":
      return listing.location?.trim() || "";
    case "images":
      return getImages(listing);
  }
}

function hasListingFieldChanged(
  listing: ListingDocument,
  field: EditableListingField,
  incoming: unknown,
): boolean {
  if (field === "images") {
    const existing = getImages(listing);
    const next = Array.isArray(incoming) ? incoming : [];
    if (existing.length !== next.length) return true;
    return existing.some((image, index) => image !== next[index]);
  }

  if (field === "price") {
    return toNumber(listing.price) !== incoming;
  }

  return getExistingListingField(listing, field) !== incoming;
}

export async function updateSellerListing(
  userId: string,
  listingId: string,
  rawBody: unknown,
): Promise<SellerListingDetail> {
  const sellerIds = getSellerIdCandidates(userId);
  const objectId = parseListingId(listingId);
  const input = parseUpdateInput(rawBody);

  const existing = await sellerListingRepository.findOwnedListing(
    sellerIds,
    objectId,
  );

  if (!existing) {
    throw new SellerListingError(404, "Listing not found");
  }

  if (existing.status === "reserved" || existing.status === "sold") {
    throw new SellerListingError(
      409,
      "This listing is reserved or sold and can no longer be edited.",
    );
  }

  // Confirmed or paid orders must remain immutable. Lock the listing so
  // order-linked information cannot drift from historical order snapshots.
  const hasProtectedOrders =
    await sellerListingRepository.hasConfirmedOrPaidOrders(objectId);

  if (hasProtectedOrders) {
    throw new SellerListingError(
      409,
      "This listing has confirmed or paid orders and can no longer be edited.",
    );
  }

  const updates: Partial<ListingDocument> = {};
  let hasChanges = false;

  for (const field of EDITABLE_LISTING_FIELDS) {
    const incoming = input[field];
    if (incoming === undefined) continue;
    if (!hasListingFieldChanged(existing, field, incoming)) continue;

    switch (field) {
      case "title":
        updates.title = incoming as string;
        break;
      case "description":
        updates.description = incoming as string;
        break;
      case "categoryId":
        updates.categoryId = incoming as string;
        break;
      case "condition":
        updates.condition = incoming as string;
        break;
      case "price":
        updates.price = incoming as number;
        break;
      case "location":
        updates.location = incoming as string;
        break;
      case "images":
        updates.images = incoming as string[];
        break;
    }
    hasChanges = true;
  }

  if (!hasChanges) {
    const ordersCount = await sellerListingRepository.countOrdersForListing(
      objectId,
    );
    return serializeDetail({ ...existing, ordersCount });
  }

  // Significant changes to live/approved listings require admin reapproval,
  // and edits to a rejected listing resubmit it for moderation. The seller
  // cannot set approval status directly; this transition is enforced
  // exclusively on the server.
  const reapprovalRequired =
    existing.status === "approved" ||
    existing.status === "active" ||
    existing.status === "rejected";

  if (reapprovalRequired) {
    updates.status = "pending";
    updates.rejectionReason = null;
  }

  const updated = await sellerListingRepository.updateOwnedListing(
    sellerIds,
    objectId,
    updates,
    typeof existing.status === "string" ? existing.status : undefined,
  );

  if (!updated) {
    throw new SellerListingError(
      409,
      "This listing changed while you were editing it. Please reload and try again.",
    );
  }

  const ordersCount = await sellerListingRepository.countOrdersForListing(
    objectId,
  );

  return serializeDetail({ ...updated, ordersCount });
}

export async function getSellerListings(
  userId: string,
  rawQuery: Record<string, unknown>,
): Promise<SellerListingsResult> {
  const sellerIds = getSellerIdCandidates(userId);
  const query = parseQuery(rawQuery);

  const [result, categories] = await Promise.all([
    sellerListingRepository.findListings(sellerIds, query),
    sellerListingRepository.findCategories(sellerIds),
  ]);

  const totalPages = Math.ceil(result.total / query.limit);

  return {
    items: result.items.map(serializeSummary),
    meta: {
      page: query.page,
      limit: query.limit,
      total: result.total,
      totalPages,
      hasNextPage: query.page < totalPages,
      hasPreviousPage: query.page > 1,
      categories,
    },
  };
}

export async function getSellerListing(
  userId: string,
  listingId: string,
): Promise<SellerListingDetail> {
  const sellerIds = getSellerIdCandidates(userId);
  const objectId = parseListingId(listingId);

  const listing = await sellerListingRepository.findOwnedListing(
    sellerIds,
    objectId,
  );

  if (!listing) {
    throw new SellerListingError(404, "Listing not found");
  }

  const [ordersCount, hasProtectedOrders] = await Promise.all([
    sellerListingRepository.countOrdersForListing(objectId),
    sellerListingRepository.hasConfirmedOrPaidOrders(objectId),
  ]);
  const isEditLocked =
    listing.status === "reserved" ||
    listing.status === "sold" ||
    hasProtectedOrders;

  return serializeDetail({ ...listing, ordersCount }, isEditLocked);
}

export async function deleteSellerListing(
  userId: string,
  listingId: string,
): Promise<DeleteSellerListingResult> {
  const sellerIds = getSellerIdCandidates(userId);
  const objectId = parseListingId(listingId);

  const result = await sellerListingRepository.softDeleteListing(
    sellerIds,
    objectId,
  );

  if (!result) {
    throw new SellerListingError(404, "Listing not found");
  }

  return {
    _id: objectId.toHexString(),
    deleted: true,
    softDeleted: true,
    hasOrders: result.ordersCount > 0,
    ordersPreserved: result.ordersCount,
  };
}

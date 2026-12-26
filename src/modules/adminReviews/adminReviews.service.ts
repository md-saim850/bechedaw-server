import { ObjectId } from "mongodb";
import { adminReviewsRepository } from "./adminReviews.repository.js";
import { removeAdminReviewSchema } from "./adminReviews.validation.js";
import type {
  AdminReview,
  AdminReviewAggregateDocument,
  AdminReviewDetail,
  AdminReviewListing,
  AdminReviewListingDocument,
  AdminReviewOrder,
  AdminReviewSeller,
  AdminReviewUser,
  AdminReviewUserDocument,
  AdminReviewsMeta,
  AdminReviewsQuery,
  RemoveAdminReviewResult,
} from "./adminReviews.types.js";
import type { ReviewOrderDocument } from "../reviews/review.repository.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const MAX_SEARCH_LENGTH = 120;
const SORT_NEWEST: Record<string, 1 | -1> = { createdAt: -1, _id: -1 };

export class AdminReviewsError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminReviewsError";
    this.status = status;
  }
}

function parseObjectId(value: string, fieldName: string): ObjectId {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new AdminReviewsError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(value);
}

function readQueryValue(value: unknown): string {
  if (Array.isArray(value)) return readQueryValue(value[0]);
  if (typeof value === "string") return value;
  return "";
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeId(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value);
}

function toNumberOrNull(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toIsoString(value: Date | string | undefined | null): string {
  return toNullableIsoString(value) ?? new Date(0).toISOString();
}

function toNullableIsoString(
  value: Date | string | undefined | null,
): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function getUserImage(
  user: AdminReviewUserDocument | null | undefined,
): string | null {
  const image = normalizeText(user?.image) || normalizeText(user?.profileImage);
  return image || null;
}

function serializeUser(
  user: AdminReviewUserDocument | null | undefined,
  fallbackId: unknown,
  fallbackName: string,
): AdminReviewUser {
  return {
    id: normalizeId(user?._id) || normalizeId(fallbackId),
    name: normalizeText(user?.name) || normalizeText(user?.email) || fallbackName,
    email: normalizeText(user?.email),
    phone: normalizeText(user?.phone),
    image: getUserImage(user),
  };
}

function serializeSeller(
  review: AdminReviewAggregateDocument,
): AdminReviewSeller {
  const seller = serializeUser(review.seller, review._effectiveSellerId, "Unknown seller");
  const businessName =
    normalizeText(review.application?.businessName) ||
    seller.name ||
    "Unknown seller";

  return {
    ...seller,
    businessName,
  };
}

function serializeListing(
  listing: AdminReviewListingDocument | null | undefined,
): AdminReviewListing | null {
  if (!listing) return null;
  const images = Array.isArray(listing.images)
    ? listing.images.filter(
        (image): image is string =>
          typeof image === "string" && image.trim().length > 0,
      )
    : [];

  return {
    _id: normalizeId(listing._id),
    title: normalizeText(listing.title) || "Listing unavailable",
    images,
    image: images[0] ?? null,
    price: toNumberOrNull(listing.price),
    condition: normalizeText(listing.condition) || null,
    location: normalizeText(listing.location) || null,
    status: normalizeText(listing.status) || null,
  };
}

function getOrderStatus(order: ReviewOrderDocument): string {
  return (
    normalizeText(order.status) ||
    normalizeText(order.orderStatus) ||
    "unknown"
  );
}

function serializeOrder(
  order: ReviewOrderDocument | null | undefined,
): AdminReviewOrder | null {
  if (!order) return null;
  return {
    _id: normalizeId(order._id),
    orderNumber: normalizeText(order.orderNumber) || null,
    status: getOrderStatus(order),
    paymentStatus: normalizeText(order.paymentStatus) || "unpaid",
    amount: toNumberOrNull(order.amount),
    createdAt: toNullableIsoString(order.createdAt),
  };
}

function serializeReview(review: AdminReviewAggregateDocument): AdminReview {
  const rawStatus = normalizeText(review.status) || "approved";
  const removed = Boolean(review.isDeleted) || rawStatus === "removed";
  const listingId =
    normalizeId(review.listingId) || normalizeId(review.listing?._id) || null;

  return {
    _id: normalizeId(review._id),
    rating: Number.isFinite(review.rating) ? review.rating : 0,
    comment: normalizeText(review.comment),
    status: removed ? "removed" : "approved",
    createdAt: toIsoString(review.createdAt),
    updatedAt: toIsoString(review.updatedAt ?? review.createdAt),
    userId: normalizeId(review.userId),
    orderId: normalizeId(review.orderId),
    listingId,
    sellerId:
      normalizeId(review._effectiveSellerId) ||
      normalizeId(review.sellerId) ||
      normalizeId(review.seller?._id),
    reviewer: serializeUser(review.reviewer, review.userId, "Unknown reviewer"),
    seller: serializeSeller(review),
    listing: serializeListing(review.listing),
    order: serializeOrder(review.order),
    removed,
    removedAt: removed ? toNullableIsoString(review.deletedAt) : null,
    removedBy: removed ? normalizeText(review.deletedBy) || null : null,
    removalReason: removed
      ? normalizeText(review.removalReason) || null
      : null,
    previousStatus: removed
      ? normalizeText(review.previousStatus) || null
      : null,
  };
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
      throw new AdminReviewsError(400, `Invalid ${name} parameter`);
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

function parseRatingFilter(raw: unknown): number | undefined {
  const value = readQueryValue(raw).trim();
  if (!value || value.toLowerCase() === "all") return undefined;

  const rating = Number(value);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new AdminReviewsError(400, "Invalid rating filter");
  }
  return rating;
}

function buildMeta(
  page: number,
  limit: number,
  total: number,
): AdminReviewsMeta {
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

function parseReviewsQuery(
  rawQuery: Record<string, unknown>,
): AdminReviewsQuery {
  const { page, limit } = parsePagination({
    page: rawQuery.page,
    limit: rawQuery.limit,
  });
  const search = readQueryValue(rawQuery.q ?? rawQuery.search)
    .trim()
    .slice(0, MAX_SEARCH_LENGTH);
  const rating = parseRatingFilter(rawQuery.rating);

  return {
    ...(search ? { search } : {}),
    ...(rating !== undefined ? { rating } : {}),
    sort: SORT_NEWEST,
    page,
    limit,
  };
}

export async function listAdminReviews(
  rawQuery: Record<string, unknown> = {},
): Promise<{ items: AdminReview[]; meta: AdminReviewsMeta }> {
  const query = parseReviewsQuery(rawQuery);
  const result = await adminReviewsRepository.findReviews(query);

  return {
    items: result.items.map(serializeReview),
    meta: buildMeta(query.page, query.limit, result.total),
  };
}

export async function getAdminReview(
  reviewId: string,
): Promise<AdminReviewDetail> {
  const objectId = parseObjectId(reviewId, "review id");
  const review = await adminReviewsRepository.findReviewById(objectId);
  if (!review) {
    throw new AdminReviewsError(404, "Review not found");
  }
  return serializeReview(review);
}

export async function removeAdminReview(
  reviewId: string,
  actorId: string,
  rawBody: unknown,
): Promise<RemoveAdminReviewResult> {
  const parsed = removeAdminReviewSchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const message =
      issue?.code === "unrecognized_keys"
        ? "Only a removal reason can be provided."
        : issue?.path[0] === "reason"
          ? issue?.message || "Invalid removal reason"
          : issue?.message || "Invalid review removal request";
    throw new AdminReviewsError(400, message);
  }

  const objectId = parseObjectId(reviewId, "review id");
  const existing = await adminReviewsRepository.findRawById(objectId);
  if (!existing) {
    throw new AdminReviewsError(404, "Review not found");
  }

  const rawStatus = normalizeText(existing.status) || "approved";
  if (existing.isDeleted || rawStatus.toLowerCase() === "removed") {
    throw new AdminReviewsError(409, "This review has already been removed");
  }

  const now = new Date();
  const reason = parsed.data.reason.trim();
  const updated = await adminReviewsRepository.softDeleteReview(
    objectId,
    actorId,
    reason,
    rawStatus,
    now,
  );
  if (!updated) {
    throw new AdminReviewsError(
      409,
      "This review changed while it was being removed. Please refresh and try again.",
    );
  }

  const review = await getAdminReview(objectId.toHexString());
  return {
    _id: objectId.toHexString(),
    deleted: true,
    softDeleted: true,
    status: "removed",
    reviewPreserved: true,
    orderId: normalizeId(existing.orderId),
    orderPreserved: true,
    removedAt: review.removedAt ?? now.toISOString(),
    removedBy: actorId,
    removalReason: review.removalReason,
    review,
  };
}

import { ObjectId } from "mongodb";
import {
  reviewRepository,
  type EligibleReviewOrderDocument,
  type PublicSellerReviewDocument,
  type ReviewDocument,
  type ReviewListingDocument,
  type ReviewOrderDocument,
  type ReviewReviewerDocument,
} from "./review.repository.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const MAX_COMMENT_LENGTH = 2000;
const DEFAULT_REVIEW_PAGE = 1;
const DEFAULT_REVIEW_LIMIT = 5;
const MAX_REVIEW_LIMIT = 50;

export class ReviewError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ReviewError";
    this.status = status;
  }
}

export type PopulatedReviewOrder = {
  _id: string;
  orderNumber: string | null;
  status: string;
  amount: number | null;
  createdAt: string | null;
};

export type PopulatedReviewListing = {
  _id: string;
  title: string;
  images: string[];
  price: number | null;
  condition: string | null;
  location: string | null;
  status: string | null;
};

export type PopulatedReview = {
  _id: string;
  rating: number;
  comment: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  orderId: string;
  listingId: string | null;
  order: PopulatedReviewOrder | null;
  listing: PopulatedReviewListing | null;
};

export type CreateReviewInput = {
  orderId: string;
  rating: unknown;
  comment?: unknown;
};

export type SellerReviewReviewer = {
  id: string;
  name: string;
  image: string | null;
};

export type SellerReviewListing = {
  _id: string;
  title: string;
  images: string[];
};

export type SellerReview = {
  _id: string;
  rating: number;
  comment: string;
  createdAt: string;
  updatedAt: string;
  listingId: string | null;
  listing: SellerReviewListing | null;
  reviewer: SellerReviewReviewer;
};

export type SellerReviewsMeta = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  averageRating: number;
};

export type EligibleReviewOrder = {
  orderId: string;
  orderNumber: string | null;
  deliveredAt: string | null;
  listing: {
    _id: string | null;
    title: string;
    image: string | null;
  };
};

function parseObjectId(value: string, fieldName: string) {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new ReviewError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(value);
}

function normalizeObjectId(value: unknown): ObjectId | null {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && OBJECT_ID_PATTERN.test(value)) {
    return new ObjectId(value);
  }
  return null;
}

function toIsoString(value: Date | string | undefined | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as Error & { code?: number }).code === 11000
  );
}

function getOrderStatus(order: ReviewOrderDocument): string {
  if (typeof order.status === "string" && order.status.trim()) {
    return order.status.trim().toLowerCase();
  }
  if (typeof order.orderStatus === "string" && order.orderStatus.trim()) {
    return order.orderStatus.trim().toLowerCase();
  }
  return "";
}

function buildOrderSummary(
  order: ReviewOrderDocument | undefined,
): PopulatedReviewOrder | null {
  if (!order) return null;
  return {
    _id: order._id.toHexString(),
    orderNumber:
      typeof order.orderNumber === "string" && order.orderNumber.trim()
        ? order.orderNumber
        : null,
    status: getOrderStatus(order) || "unknown",
    amount:
      typeof order.amount === "number" && Number.isFinite(order.amount)
        ? order.amount
        : null,
    createdAt: toIsoString(order.createdAt),
  };
}

function buildListingSummary(
  listing: ReviewListingDocument | undefined,
): PopulatedReviewListing | null {
  if (!listing) return null;
  return {
    _id: listing._id.toHexString(),
    title: listing.title,
    images: Array.isArray(listing.images)
      ? listing.images.filter(
          (image): image is string => typeof image === "string",
        )
      : [],
    price:
      typeof listing.price === "number" && Number.isFinite(listing.price)
        ? listing.price
        : null,
    condition: typeof listing.condition === "string" ? listing.condition : null,
    location: typeof listing.location === "string" ? listing.location : null,
    status: typeof listing.status === "string" ? listing.status : null,
  };
}

async function populateReviews(
  documents: ReviewDocument[],
): Promise<PopulatedReview[]> {
  if (!documents.length) return [];

  const orderIds = documents.map((doc) => doc.orderId);
  const listingIds = documents
    .map((doc) => doc.listingId)
    .filter((id): id is ObjectId => id instanceof ObjectId);

  const [orders, listings] = await Promise.all([
    reviewRepository.findOrdersByIds(orderIds),
    reviewRepository.findListingsByIds(listingIds),
  ]);

  const ordersById = new Map(
    orders.map((order) => [order._id.toHexString(), order]),
  );
  const listingsById = new Map(
    listings.map((listing) => [listing._id.toHexString(), listing]),
  );

  return documents.map((doc) => {
    const orderId = doc.orderId.toHexString();
    const listingId = doc.listingId ? doc.listingId.toHexString() : null;

    return {
      _id: doc._id ? doc._id.toHexString() : orderId,
      rating: doc.rating,
      comment: doc.comment,
      status: doc.status,
      createdAt: toIsoString(doc.createdAt) ?? new Date(0).toISOString(),
      updatedAt: toIsoString(doc.updatedAt) ?? new Date(0).toISOString(),
      orderId,
      listingId,
      order: buildOrderSummary(ordersById.get(orderId)),
      listing: listingId
        ? buildListingSummary(listingsById.get(listingId))
        : null,
    };
  });
}

export async function getMyReviews(userId: string) {
  const userObjectId = parseObjectId(userId, "user id");
  const documents = await reviewRepository.findByUser(userObjectId);
  return populateReviews(documents);
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeId(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value);
}

function normalizeImageUrl(
  reviewer: ReviewReviewerDocument | null | undefined,
): string | null {
  const image =
    normalizeText(reviewer?.image) || normalizeText(reviewer?.profileImage);
  return image || null;
}

function serializeSellerReview(
  review: PublicSellerReviewDocument,
): SellerReview {
  const reviewer = review.reviewer ?? null;
  const reviewerName = normalizeText(reviewer?.name) || "Bechedaw buyer";
  const listing = review.listing ?? null;
  const images = Array.isArray(listing?.images)
    ? listing.images.filter(
        (image): image is string =>
          typeof image === "string" && image.trim().length > 0,
      )
    : [];

  return {
    _id: normalizeId(review._id),
    rating:
      typeof review.rating === "number" && Number.isFinite(review.rating)
        ? review.rating
        : 0,
    comment: normalizeText(review.comment),
    createdAt: toIsoString(review.createdAt) ?? new Date(0).toISOString(),
    updatedAt:
      toIsoString(review.updatedAt ?? review.createdAt) ??
      new Date(0).toISOString(),
    listingId:
      normalizeId(review.listingId) || normalizeId(listing?._id) || null,
    listing: listing
      ? {
          _id: normalizeId(listing._id),
          title: normalizeText(listing.title) || "Listing unavailable",
          images,
        }
      : null,
    reviewer: {
      id: normalizeId(reviewer?._id),
      name: reviewerName,
      image: normalizeImageUrl(reviewer),
    },
  };
}

function parseReviewPagination(query: {
  page?: unknown;
  limit?: unknown;
}): { page: number; limit: number } {
  const parseValue = (
    raw: unknown,
    fallback: number,
    min: number,
    max: number,
    name: string,
  ) => {
    if (raw === undefined || raw === null || raw === "") return fallback;
    const value = Array.isArray(raw) ? raw[0] : raw;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < min) {
      throw new ReviewError(400, `Invalid ${name} parameter`);
    }
    return Math.min(max, parsed);
  };

  return {
    page: parseValue(
      query.page,
      DEFAULT_REVIEW_PAGE,
      1,
      Number.MAX_SAFE_INTEGER,
      "page",
    ),
    limit: parseValue(
      query.limit,
      DEFAULT_REVIEW_LIMIT,
      1,
      MAX_REVIEW_LIMIT,
      "limit",
    ),
  };
}

export async function getSellerReviews(
  sellerIdRaw: string,
  rawQuery: Record<string, unknown> = {},
): Promise<{ items: SellerReview[]; meta: SellerReviewsMeta }> {
  const sellerObjectId = parseObjectId(sellerIdRaw, "seller id");
  const { page, limit } = parseReviewPagination(rawQuery);
  const result = await reviewRepository.findPublicBySeller(
    sellerObjectId,
    page,
    limit,
  );

  const totalPages = result.total > 0 ? Math.ceil(result.total / limit) : 0;
  const averageRating =
    Number.isFinite(result.averageRating) && result.averageRating > 0
      ? Math.round(result.averageRating * 100) / 100
      : 0;

  return {
    items: result.items.map(serializeSellerReview),
    meta: {
      page,
      limit,
      total: result.total,
      totalPages,
      hasNextPage: result.total > 0 && page < totalPages,
      hasPreviousPage: result.total > 0 && page > 1,
      averageRating,
    },
  };
}

function serializeEligibleReviewOrder(
  order: EligibleReviewOrderDocument,
): EligibleReviewOrder {
  const listing = order.listing ?? null;
  const snapshot = order.listingSnapshot ?? null;
  const listingId =
    normalizeId(order.listingId) || normalizeId(listing?._id) || null;
  const listingImage =
    normalizeText(snapshot?.image) ||
    (Array.isArray(listing?.images)
      ? listing.images.find(
          (image): image is string =>
            typeof image === "string" && image.trim().length > 0,
        ) ?? ""
      : "");
  const deliveredAt =
    toIsoString(order.deliveredAt) ??
    toIsoString(order.updatedAt) ??
    toIsoString(order.createdAt);

  return {
    orderId: normalizeId(order._id),
    orderNumber: normalizeText(order.orderNumber) || null,
    deliveredAt,
    listing: {
      _id: listingId,
      title:
        normalizeText(snapshot?.title) ||
        normalizeText(listing?.title) ||
        "Listing unavailable",
      image: normalizeText(listingImage) || null,
    },
  };
}

export async function getPublicTestimonials(limitParam: unknown) {
  const parsed = Number(limitParam);
  const limit = Number.isFinite(parsed)
    ? Math.min(12, Math.max(1, Math.floor(parsed)))
    : 6;

  const items = await reviewRepository.findPublicTestimonials(limit);
  return items
    .filter((item) => typeof item.comment === "string" && item.comment.trim().length > 0)
    .map(serializeSellerReview);
}

export async function getEligibleReviewOrders(
  userId: string,
  sellerIdRaw: string,
): Promise<EligibleReviewOrder[]> {
  const userObjectId = parseObjectId(userId, "user id");
  const sellerObjectId = parseObjectId(sellerIdRaw, "seller id");
  const orders = await reviewRepository.findEligibleOrdersForSeller(
    userObjectId,
    sellerObjectId,
  );

  return orders.map(serializeEligibleReviewOrder);
}

export async function createReview(userId: string, input: CreateReviewInput) {
  const userObjectId = parseObjectId(userId, "user id");

  const rawOrderId =
    typeof input.orderId === "string" ? input.orderId.trim() : "";
  if (!rawOrderId) {
    throw new ReviewError(400, "orderId is required");
  }
  const orderObjectId = parseObjectId(rawOrderId, "order id");

  const rating = Number(input.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new ReviewError(400, "Rating must be an integer between 1 and 5");
  }

  let comment = "";
  if (input.comment !== undefined && input.comment !== null) {
    if (typeof input.comment !== "string") {
      throw new ReviewError(400, "Comment must be text");
    }
    comment = input.comment.trim();
    if (comment.length > MAX_COMMENT_LENGTH) {
      throw new ReviewError(
        400,
        `Comment must be ${MAX_COMMENT_LENGTH} characters or fewer`,
      );
    }
  }

  await reviewRepository.ensureIndexes();

  const order = await reviewRepository.findOrderById(orderObjectId);
  if (!order) {
    throw new ReviewError(404, "Order not found");
  }

  if (String(order.buyerId ?? "") !== userId) {
    throw new ReviewError(404, "Order not found");
  }

  if (getOrderStatus(order) !== "delivered") {
    throw new ReviewError(400, "Only delivered orders can be reviewed");
  }

  const existing = await reviewRepository.findOne(
    userObjectId,
    orderObjectId,
  );
  if (existing) {
    throw new ReviewError(409, "You have already reviewed this order");
  }

  const now = new Date();
  const document: ReviewDocument = {
    userId: userObjectId,
    orderId: orderObjectId,
    listingId: normalizeObjectId(order.listingId),
    ...(order.sellerId !== undefined && order.sellerId !== null
      ? { sellerId: String(order.sellerId) }
      : {}),
    rating,
    comment,
    status: "approved",
    createdAt: now,
    updatedAt: now,
  };

  try {
    const created = await reviewRepository.insert(document);
    const [review] = await populateReviews([created]);
    return review;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new ReviewError(409, "You have already reviewed this order");
    }
    throw error;
  }
}

import { ObjectId } from "mongodb";
import {
  reviewRepository,
  type ReviewDocument,
  type ReviewListingDocument,
  type ReviewOrderDocument,
} from "./review.repository.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const MAX_COMMENT_LENGTH = 2000;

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
  if (typeof order.status === "string" && order.status) return order.status;
  if (typeof order.orderStatus === "string" && order.orderStatus) {
    return order.orderStatus;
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

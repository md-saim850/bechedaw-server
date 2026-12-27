import { ObjectId } from "mongodb";
import {
  usersRepository,
  type BuyerRecentOrderAggregate,
  type BuyerRecentReviewAggregate,
} from "./users.repository.js";
import { updateProfileSchema } from "./users.validation.js";
import type {
  BuyerDashboardOverview,
  BuyerDashboardRecentOrder,
  BuyerDashboardRecentReview,
  ProfileAddress,
  ProfileUpdateFields,
  UserProfile,
  UserProfileDocument,
} from "./users.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

export class UserProfileError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "UserProfileError";
    this.status = status;
  }
}

function parseObjectId(value: string, fieldName: string) {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new UserProfileError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(value);
}

function toIsoString(value: Date | string | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function normalizeAddress(
  value: UserProfileDocument["address"],
): ProfileAddress {
  if (typeof value === "string") {
    return {
      division: "",
      district: "",
      area: "",
      fullAddress: value,
    };
  }

  if (value && typeof value === "object" && !Array.isArray(value)) {
    return {
      division: typeof value.division === "string" ? value.division : "",
      district: typeof value.district === "string" ? value.district : "",
      area: typeof value.area === "string" ? value.area : "",
      fullAddress:
        typeof value.fullAddress === "string" ? value.fullAddress : "",
    };
  }

  return { division: "", district: "", area: "", fullAddress: "" };
}

function serializeProfile(user: UserProfileDocument): UserProfile {
  return {
    id: user._id.toHexString(),
    name: typeof user.name === "string" ? user.name : "",
    email: typeof user.email === "string" ? user.email : "",
    image: typeof user.image === "string" ? user.image : "",
    phone: typeof user.phone === "string" ? user.phone : "",
    address: normalizeAddress(user.address),
    role: typeof user.role === "string" ? user.role : "user",
    sellerStatus:
      typeof user.sellerStatus === "string" ? user.sellerStatus : "none",
    emailVerified: Boolean(user.emailVerified),
    createdAt: toIsoString(user.createdAt),
    updatedAt: toIsoString(user.updatedAt),
  };
}

export async function getMyProfile(userId: string): Promise<UserProfile> {
  const userObjectId = parseObjectId(userId, "user id");
  const user = await usersRepository.findById(userObjectId);
  if (!user) {
    throw new UserProfileError(404, "User not found");
  }
  return serializeProfile(user);
}

export async function updateMyProfile(
  userId: string,
  input: unknown,
): Promise<UserProfile> {
  const userObjectId = parseObjectId(userId, "user id");

  const parsed = updateProfileSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new UserProfileError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid profile data",
    );
  }

  const data = parsed.data;
  if (Object.keys(data).length === 0) {
    throw new UserProfileError(400, "No profile fields to update");
  }

  const existing = await usersRepository.findById(userObjectId);
  if (!existing) {
    throw new UserProfileError(404, "User not found");
  }

  const updates: ProfileUpdateFields = {};
  if (data.name !== undefined) updates.name = data.name;
  if (data.image !== undefined) updates.image = data.image;
  if (data.phone !== undefined) updates.phone = data.phone;
  if (data.address !== undefined) {
    const currentAddress = normalizeAddress(existing.address);
    updates.address = {
      division:
        data.address.division !== undefined
          ? data.address.division
          : currentAddress.division,
      district:
        data.address.district !== undefined
          ? data.address.district
          : currentAddress.district,
      area:
        data.address.area !== undefined
          ? data.address.area
          : currentAddress.area,
      fullAddress:
        data.address.fullAddress !== undefined
          ? data.address.fullAddress
          : currentAddress.fullAddress,
    };
  }

  if (Object.keys(updates).length === 0) {
    throw new UserProfileError(400, "No profile fields to update");
  }

  const updated = await usersRepository.updateProfile(userObjectId, updates);
  if (!updated) {
    throw new UserProfileError(404, "User not found");
  }
  return serializeProfile(updated);
}

function serializeRecentOrder(
  order: BuyerRecentOrderAggregate,
): BuyerDashboardRecentOrder {
  const listingId =
    order._listing?._id?.toHexString() ??
    (order.listingId ? String(order.listingId) : null);
  const title =
    order._listing?.title?.trim() ||
    order.listingSnapshot?.title?.trim() ||
    "Marketplace Listing";
  const image =
    order._listing?.images?.[0] || order.listingSnapshot?.image || null;

  const rawStatus =
    typeof order.status === "string" && order.status.trim()
      ? order.status.trim().toLowerCase()
      : typeof order.orderStatus === "string" && order.orderStatus.trim()
        ? order.orderStatus.trim().toLowerCase()
        : "pending";
  const rawPaymentStatus =
    typeof order.paymentStatus === "string" && order.paymentStatus.trim()
      ? order.paymentStatus.trim().toLowerCase()
      : "unpaid";

  const amount = Number(order.amount);

  return {
    _id: order._id.toHexString(),
    orderNumber:
      typeof order.orderNumber === "string" && order.orderNumber.trim()
        ? order.orderNumber.trim()
        : null,
    listing: {
      _id: listingId,
      title,
      image,
    },
    amount: Number.isFinite(amount) ? amount : 0,
    paymentStatus: rawPaymentStatus,
    orderStatus: rawStatus,
    createdAt: toIsoString(order.createdAt),
  };
}

function serializeRecentReview(
  review: BuyerRecentReviewAggregate,
): BuyerDashboardRecentReview {
  const listingId =
    review._listing?._id?.toHexString() ??
    (review.listingId
      ? String(review.listingId)
      : review._order?.listingId
        ? String(review._order.listingId)
        : null);
  const title =
    review._listing?.title?.trim() ||
    review._order?.listingSnapshot?.title?.trim() ||
    "Marketplace Listing";
  const image =
    review._listing?.images?.[0] ||
    review._order?.listingSnapshot?.image ||
    null;

  const rating = Number(review.rating);

  return {
    _id: review._id.toHexString(),
    rating: Number.isFinite(rating) ? rating : 0,
    comment: typeof review.comment === "string" ? review.comment : "",
    createdAt: toIsoString(review.createdAt),
    listing: {
      _id: listingId,
      title,
      image,
    },
  };
}

export async function getBuyerDashboardOverview(
  userId: string,
): Promise<BuyerDashboardOverview> {
  const userObjectId = parseObjectId(userId, "user id");
  const buyerIds: Array<string | ObjectId> = [
    userObjectId.toHexString(),
    userObjectId,
  ];
  if (userId !== userObjectId.toHexString()) {
    buyerIds.push(userId);
  }

  const [orderStats, wishlistCount, totalReviews, recentOrders, recentReviews] =
    await Promise.all([
      usersRepository.getBuyerOrderStats(buyerIds),
      usersRepository.countBuyerWishlist(buyerIds),
      usersRepository.countBuyerReviews(buyerIds),
      usersRepository.findRecentBuyerOrders(buyerIds, 5),
      usersRepository.findRecentBuyerReviews(buyerIds, 5),
    ]);

  return {
    totalOrders: orderStats.totalOrders,
    totalAmountSpent: orderStats.totalAmountSpent,
    wishlistCount,
    totalReviews,
    recentOrders: recentOrders.map(serializeRecentOrder),
    recentReviews: recentReviews.map(serializeRecentReview),
  };
}

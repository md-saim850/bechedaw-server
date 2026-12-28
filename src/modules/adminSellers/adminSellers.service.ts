import { ObjectId } from "mongodb";
import { adminSellersRepository } from "./adminSellers.repository.js";
import {
  adminSellerBanSchema,
  adminSellerSuspensionSchema,
} from "./adminSellers.validation.js";
import type {
  AdminSeller,
  AdminSellerApplication,
  AdminSellerApplicationDocument,
  AdminSellerApplicationStatus,
  AdminSellerDetail,
  AdminSellerListDocument,
  AdminSellersMeta,
  AdminSellerStatus,
  AdminSellerUpdateFields,
  AdminSellerUserDocument,
} from "./adminSellers.types.js";
import {
  adminReviewSchema,
} from "../sellerApplication/sellerApplication.validation.js";
import {
  getApplicationDocument,
  reviewApplication,
  SellerApplicationError,
} from "../sellerApplication/sellerApplication.service.js";
import type { AdminReviewInput } from "../sellerApplication/sellerApplication.types.js";
import {
  getSellerListings,
  SellerListingError,
} from "../sellerListings/sellerListing.service.js";
import type { SellerListingSummary } from "../sellerListings/sellerListing.types.js";
import {
  getSellerSales,
  SellerSalesError,
} from "../sellerSales/sellerSales.service.js";
import type { SellerSalesOrder } from "../sellerSales/sellerSales.types.js";
import { sellerDashboardRepository } from "../sellerDashboard/sellerDashboard.repository.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const DEFAULT_SUB_LIMIT = 10;
const MAX_SEARCH_LENGTH = 120;
const DOCUMENT_URL_PREFIX = "/api/seller-applications/documents/";
const ALLOWED_STATUS_FILTERS = new Set([
  "pending",
  "approved",
  "rejected",
  "suspended",
]);
const APPLICATION_STATUSES = new Set<AdminSellerApplicationStatus>([
  "pending",
  "approved",
  "rejected",
]);

export class AdminSellersError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminSellersError";
    this.status = status;
  }
}

function parseObjectId(value: string, fieldName: string): ObjectId {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new AdminSellersError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(value);
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeId(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value);
}

function toIsoString(value: Date | string | undefined | null): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeRole(value: unknown): string {
  const role = normalizeText(value).toLowerCase();
  return role || "user";
}

function normalizeSellerStatus(
  value: unknown,
  role: string,
): AdminSellerStatus {
  const status = normalizeText(value).toLowerCase();
  if (
    status === "pending" ||
    status === "rejected" ||
    status === "suspended"
  ) {
    return status;
  }
  if (role === "seller") return "approved";
  if (status === "approved") return "approved";
  return "none";
}

function normalizeApplicationStatus(
  value: unknown,
): AdminSellerApplicationStatus {
  const status = normalizeText(value).toLowerCase();
  return APPLICATION_STATUSES.has(status as AdminSellerApplicationStatus)
    ? (status as AdminSellerApplicationStatus)
    : "pending";
}

function parsePagination(
  query: { page?: unknown; limit?: unknown },
  defaultLimit: number,
  maxLimit: number,
): { page: number; limit: number } {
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
      throw new AdminSellersError(400, `Invalid ${name} parameter`);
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
    limit: parseValue(query.limit, defaultLimit, 1, maxLimit, "limit"),
  };
}

function buildMeta(
  page: number,
  limit: number,
  total: number,
): AdminSellersMeta {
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

function toNullableIsoString(
  value: Date | string | null | undefined,
): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toNullableIdString(
  value: ObjectId | string | null | undefined,
): string | null {
  if (!value) return null;
  if (value instanceof ObjectId) return value.toHexString();
  const trimmed = String(value).trim();
  return trimmed || null;
}

function serializeApplication(
  application: AdminSellerApplicationDocument,
): AdminSellerApplication {
  return {
    _id: application._id.toHexString(),
    userId: normalizeId(application.userId),
    businessName: normalizeText(application.businessName),
    description: normalizeText(application.description),
    address: normalizeText(application.address),
    phone: normalizeText(application.phone),
    logo: normalizeText(application.logo) || null,
    documentUrl: normalizeText(application.documentUrl),
    status: normalizeApplicationStatus(application.status),
    rejectionReason: normalizeText(application.rejectionReason) || null,
    approvedAt: toNullableIsoString(application.approvedAt),
    approvedBy: toNullableIdString(application.approvedBy),
    rejectedAt: toNullableIsoString(application.rejectedAt),
    rejectedBy: toNullableIdString(application.rejectedBy),
    createdAt: toIsoString(application.createdAt),
    updatedAt: toIsoString(application.updatedAt),
  };
}

type SellerUserLike = AdminSellerUserDocument & {
  resolvedSellerStatus?: string;
  application?: AdminSellerApplicationDocument | null;
};

function serializeSeller(
  user: SellerUserLike,
  applicationOverride?: AdminSellerApplicationDocument | null,
): AdminSeller {
  const application =
    applicationOverride === undefined
      ? (user.application ?? null)
      : applicationOverride;
  const role = normalizeRole(user.role);
  const sellerStatus = normalizeSellerStatus(
    user.resolvedSellerStatus ?? user.sellerStatus,
    role,
  );
  const ownerName = normalizeText(user.name);
  const businessName =
    normalizeText(application?.businessName) || ownerName || "Unnamed seller";
  const userImage = normalizeText(user.image);
  const applicationLogo = normalizeText(application?.logo);

  return {
    _id: user._id.toHexString(),
    name: ownerName,
    email: normalizeText(user.email),
    image: userImage || null,
    phone: normalizeText(application?.phone) || normalizeText(user.phone),
    role,
    sellerStatus,
    isBanned: Boolean(user.isBanned),
    emailVerified: Boolean(user.emailVerified),
    businessName,
    logo: applicationLogo || userImage || null,
    hasApplication: Boolean(application),
    applicationId: application?._id ? application._id.toHexString() : null,
    applicationStatus: application
      ? normalizeApplicationStatus(application.status)
      : null,
    rejectionReason: normalizeText(application?.rejectionReason) || null,
    hasDocument: Boolean(normalizeText(application?.documentUrl)),
    appliedAt: application?.createdAt
      ? toIsoString(application.createdAt)
      : null,
    createdAt: toIsoString(user.createdAt),
    updatedAt: toIsoString(user.updatedAt),
  };
}

async function requireSellerAccount(targetId: string) {
  const targetObjectId = parseObjectId(targetId, "seller id");
  const user = await adminSellersRepository.findSellerUserById(targetObjectId);
  if (!user) {
    throw new AdminSellersError(404, "Seller not found");
  }
  return { targetObjectId, user };
}

async function requireAdminActor(actorId: string): Promise<ObjectId> {
  const actorObjectId = parseObjectId(actorId, "admin id");
  const actor = await adminSellersRepository.findUserById(actorObjectId);
  if (!actor || normalizeRole(actor.role) !== "admin" || actor.isBanned) {
    throw new AdminSellersError(
      403,
      "Only admins can manage seller accounts",
    );
  }
  return actorObjectId;
}

export async function approveAdminSeller(
  actorId: string,
  sellerId: string,
): Promise<AdminSeller> {
  const adminObjectId = await requireAdminActor(actorId);
  const { targetObjectId, user } = await requireSellerAccount(sellerId);
  assertNotSelf(actorId, targetObjectId, "You cannot approve your own account");

  if (Boolean(user.isBanned)) {
    throw new AdminSellersError(400, "Banned accounts cannot be approved");
  }

  const role = normalizeRole(user.role);
  const status = normalizeSellerStatus(user.sellerStatus, role);
  if (status === "approved") {
    throw new AdminSellersError(409, "Seller is already approved");
  }
  if (status !== "pending") {
    throw new AdminSellersError(
      409,
      "Only pending sellers can be approved",
    );
  }

  const now = new Date();
  const updated = await adminSellersRepository.approvePendingSellerById(
    targetObjectId,
    now,
  );
  if (!updated) {
    throw new AdminSellersError(
      409,
      "Seller is no longer pending approval",
    );
  }

  await adminSellersRepository.approvePendingApplicationByUserId(
    targetObjectId,
    adminObjectId,
    now,
  );

  const application =
    await adminSellersRepository.findApplicationByUserId(targetObjectId);
  return serializeSeller(updated, application);
}

function assertNotSelf(actorId: string, targetId: ObjectId, message: string) {
  if (actorId.toLowerCase() === targetId.toHexString().toLowerCase()) {
    throw new AdminSellersError(403, message);
  }
}

async function getAdminSellerSummary(
  userId: ObjectId,
): Promise<AdminSeller> {
  const [user, application] = await Promise.all([
    adminSellersRepository.findSellerUserById(userId),
    adminSellersRepository.findApplicationByUserId(userId),
  ]);
  if (!user) {
    throw new AdminSellersError(404, "Seller not found");
  }
  return serializeSeller(user, application);
}

export async function listAdminSellers(query: {
  q?: unknown;
  status?: unknown;
  page?: unknown;
  limit?: unknown;
}): Promise<{ items: AdminSeller[]; meta: AdminSellersMeta }> {
  const { page, limit } = parsePagination(query, DEFAULT_LIMIT, MAX_LIMIT);
  const search =
    typeof query.q === "string"
      ? query.q.trim().slice(0, MAX_SEARCH_LENGTH)
      : "";

  const rawStatus =
    typeof query.status === "string"
      ? query.status.trim().toLowerCase()
      : "";
  let status: string | undefined;
  if (rawStatus && rawStatus !== "all") {
    if (!ALLOWED_STATUS_FILTERS.has(rawStatus)) {
      throw new AdminSellersError(400, "Invalid seller status filter");
    }
    status = rawStatus;
  }

  const result = await adminSellersRepository.findSellers({
    search,
    status,
    skip: (page - 1) * limit,
    limit,
  });

  return {
    items: result.items.map((item) =>
      serializeSeller(item as AdminSellerListDocument),
    ),
    meta: buildMeta(page, limit, result.total),
  };
}

export async function getAdminSellerDetail(
  sellerId: string,
): Promise<AdminSellerDetail> {
  const { targetObjectId, user } = await requireSellerAccount(sellerId);
  const sellerIds = [targetObjectId.toHexString(), targetObjectId];

  const [application, listingStats, orderStats] = await Promise.all([
    adminSellersRepository.findApplicationByUserId(targetObjectId),
    sellerDashboardRepository.getListingStats(sellerIds),
    sellerDashboardRepository.getOrderStats(sellerIds),
  ]);

  const summary = serializeSeller(user, application);

  return {
    ...summary,
    application: application ? serializeApplication(application) : null,
    stats: {
      totalListings: toNumber(listingStats.totalListings),
      activeListings: toNumber(listingStats.activeListings),
      pendingListings: toNumber(listingStats.pendingListings),
      soldListings: toNumber(listingStats.soldListings),
      totalOrders: toNumber(orderStats.totalOrdersReceived),
      totalSales: toNumber(orderStats.completedSales),
      totalRevenue: toNumber(orderStats.totalSalesRevenue),
      pendingShipments: toNumber(orderStats.pendingShipments),
    },
  };
}

export async function getAdminSellerDocument(adminId: string, sellerId: string) {
  const { targetObjectId } = await requireSellerAccount(sellerId);
  const application =
    await adminSellersRepository.findApplicationByUserId(targetObjectId);
  const documentUrl = normalizeText(application?.documentUrl);

  if (!application || !documentUrl) {
    throw new AdminSellersError(404, "No verification document uploaded");
  }
  if (!documentUrl.startsWith(DOCUMENT_URL_PREFIX)) {
    throw new AdminSellersError(404, "Verification document not found");
  }

  const filename = documentUrl.slice(DOCUMENT_URL_PREFIX.length);
  if (!filename || filename.includes("/") || filename.includes("..")) {
    throw new AdminSellersError(404, "Verification document not found");
  }

  try {
    return await getApplicationDocument(adminId, filename);
  } catch (error) {
    if (error instanceof SellerApplicationError) {
      throw new AdminSellersError(error.status, error.message);
    }
    throw error;
  }
}

export async function getAdminSellerListings(
  sellerId: string,
  query: { page?: unknown; limit?: unknown },
): Promise<{ items: SellerListingSummary[]; meta: AdminSellersMeta }> {
  const { targetObjectId } = await requireSellerAccount(sellerId);
  const { page, limit } = parsePagination(
    query,
    DEFAULT_SUB_LIMIT,
    MAX_LIMIT,
  );

  try {
    const result = await getSellerListings(targetObjectId.toHexString(), {
      page: String(page),
      limit: String(limit),
    });
    return {
      items: result.items,
      meta: buildMeta(page, limit, result.meta.total),
    };
  } catch (error) {
    if (error instanceof SellerListingError) {
      throw new AdminSellersError(error.status, error.message);
    }
    throw error;
  }
}

export async function getAdminSellerSales(
  sellerId: string,
  query: { page?: unknown; limit?: unknown },
): Promise<{ items: SellerSalesOrder[]; meta: AdminSellersMeta }> {
  const { targetObjectId } = await requireSellerAccount(sellerId);
  const { page, limit } = parsePagination(
    query,
    DEFAULT_SUB_LIMIT,
    MAX_LIMIT,
  );

  try {
    const result = await getSellerSales(targetObjectId.toHexString(), {
      page: String(page),
      limit: String(limit),
    });
    return {
      items: result.items,
      meta: buildMeta(page, limit, result.meta.total),
    };
  } catch (error) {
    if (error instanceof SellerSalesError) {
      throw new AdminSellersError(error.status, error.message);
    }
    throw error;
  }
}

export async function reviewAdminSellerApplication(
  actorId: string,
  sellerId: string,
  input: unknown,
): Promise<AdminSeller> {
  const parsed = adminReviewSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new AdminSellersError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid review details",
    );
  }

  const { targetObjectId, user } = await requireSellerAccount(sellerId);
  assertNotSelf(actorId, targetObjectId, "You cannot review your own account");

  if (
    parsed.data.status === "approved" &&
    normalizeRole(user.role) === "seller"
  ) {
    return approveAdminSeller(actorId, sellerId);
  }

  if (Boolean(user.isBanned)) {
    throw new AdminSellersError(400, "Banned accounts cannot be reviewed");
  }

  const application =
    await adminSellersRepository.findApplicationByUserId(targetObjectId);
  if (!application) {
    throw new AdminSellersError(404, "Seller application not found");
  }

  const applicationStatus = normalizeText(application.status).toLowerCase();
  if (applicationStatus !== "pending") {
    throw new AdminSellersError(
      409,
      applicationStatus === "approved"
        ? "Seller application has already been approved"
        : applicationStatus === "rejected"
          ? parsed.data.status === "approved"
            ? "Rejected sellers must submit a new application before approval"
            : "Seller application has already been rejected"
          : "Only pending seller applications can be reviewed",
    );
  }

  const role = normalizeRole(user.role);
  const sellerStatus = normalizeSellerStatus(user.sellerStatus, role);
  if (parsed.data.status === "approved" && sellerStatus === "approved") {
    throw new AdminSellersError(409, "Seller is already approved");
  }

  const reviewInput: AdminReviewInput = {
    status: parsed.data.status,
    rejectionReason: parsed.data.rejectionReason ?? "",
  };

  try {
    await reviewApplication(
      actorId,
      application._id.toHexString(),
      reviewInput,
    );
  } catch (error) {
    if (error instanceof SellerApplicationError) {
      throw new AdminSellersError(error.status, error.message);
    }
    throw error;
  }

  return getAdminSellerSummary(targetObjectId);
}

export async function updateAdminSellerSuspension(
  actorId: string,
  sellerId: string,
  input: unknown,
): Promise<AdminSeller> {
  const parsed = adminSellerSuspensionSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new AdminSellersError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid suspension status",
    );
  }

  const { targetObjectId, user } = await requireSellerAccount(sellerId);
  assertNotSelf(actorId, targetObjectId, "You cannot modify your own account");

  const role = normalizeRole(user.role);
  const status = normalizeSellerStatus(user.sellerStatus, role);
  const suspended = parsed.data.suspended;

  if (suspended) {
    if (status === "suspended") {
      throw new AdminSellersError(409, "Seller is already suspended");
    }
    if (status !== "approved") {
      throw new AdminSellersError(
        400,
        "Only approved sellers can be suspended",
      );
    }
    if (Boolean(user.isBanned)) {
      throw new AdminSellersError(
        400,
        "Banned sellers cannot be suspended",
      );
    }
  } else {
    if (status !== "suspended") {
      throw new AdminSellersError(400, "Seller is not currently suspended");
    }
    if (Boolean(user.isBanned)) {
      throw new AdminSellersError(
        400,
        "Unban the seller before reinstating the account",
      );
    }
  }

  const fields: AdminSellerUpdateFields = {
    sellerStatus: suspended ? "suspended" : "approved",
    updatedAt: new Date(),
  };
  const updated = await adminSellersRepository.updateUserById(
    targetObjectId,
    fields,
  );
  if (!updated) {
    throw new AdminSellersError(404, "Seller not found");
  }

  const application =
    await adminSellersRepository.findApplicationByUserId(targetObjectId);
  return serializeSeller(updated, application);
}

export async function updateAdminSellerBanStatus(
  actorId: string,
  sellerId: string,
  input: unknown,
): Promise<AdminSeller> {
  const parsed = adminSellerBanSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new AdminSellersError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid ban status",
    );
  }

  const { targetObjectId, user } = await requireSellerAccount(sellerId);
  assertNotSelf(actorId, targetObjectId, "You cannot modify your own account");

  const role = normalizeRole(user.role);
  const status = normalizeSellerStatus(user.sellerStatus, role);
  if (
    role !== "seller" ||
    (status !== "approved" && status !== "suspended")
  ) {
    throw new AdminSellersError(
      400,
      "Only approved sellers can be banned or unbanned",
    );
  }

  const isBanned = parsed.data.isBanned;
  const currentlyBanned = Boolean(user.isBanned);
  if (isBanned && currentlyBanned) {
    throw new AdminSellersError(409, "Seller is already banned");
  }
  if (!isBanned && !currentlyBanned) {
    throw new AdminSellersError(400, "Seller is not currently banned");
  }

  const updated = await adminSellersRepository.updateUserById(
    targetObjectId,
    { isBanned, updatedAt: new Date() },
  );
  if (!updated) {
    throw new AdminSellersError(404, "Seller not found");
  }

  const application =
    await adminSellersRepository.findApplicationByUserId(targetObjectId);
  return serializeSeller(updated, application);
}

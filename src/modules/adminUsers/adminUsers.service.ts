import { ObjectId, type Filter } from "mongodb";
import { z } from "zod";
import { adminUsersRepository } from "./adminUsers.repository.js";
import type {
  AdminUser,
  AdminUserAddress,
  AdminUserDetail,
  AdminUserDocument,
  AdminUserOrder,
  AdminUsersMeta,
} from "./adminUsers.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const DEFAULT_ORDER_LIMIT = 5;
const MAX_ORDER_LIMIT = 20;
const MAX_SEARCH_LENGTH = 100;

const updateBanSchema = z
  .object({
    isBanned: z.boolean({
      message: "isBanned must be a boolean",
    }),
  })
  .strict();

export class AdminUsersError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminUsersError";
    this.status = status;
  }
}

function parseObjectId(value: string, fieldName: string) {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new AdminUsersError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(value);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toIsoString(value: Date | string | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeId(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value);
}

function normalizeAddress(
  value: AdminUserDocument["address"],
): AdminUserAddress {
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
      division: normalizeText(value.division),
      district: normalizeText(value.district),
      area: normalizeText(value.area),
      fullAddress: normalizeText(value.fullAddress),
    };
  }

  return { division: "", district: "", area: "", fullAddress: "" };
}

function normalizeRole(value: unknown): string {
  const role = normalizeText(value).toLowerCase();
  return role || "user";
}

function normalizeSellerStatus(value: unknown, role: string): string {
  const status = normalizeText(value).toLowerCase();
  if (status) return status;
  return role === "seller" ? "approved" : "none";
}

function serializeUser(user: AdminUserDocument): AdminUser {
  const role = normalizeRole(user.role);
  return {
    _id: user._id.toHexString(),
    name: normalizeText(user.name),
    email: normalizeText(user.email),
    image: normalizeText(user.image) || null,
    phone: normalizeText(user.phone),
    role,
    sellerStatus: normalizeSellerStatus(user.sellerStatus, role),
    isBanned: Boolean(user.isBanned),
    emailVerified: Boolean(user.emailVerified),
    createdAt: toIsoString(user.createdAt),
    updatedAt: toIsoString(user.updatedAt),
  };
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
      throw new AdminUsersError(400, `Invalid ${name} parameter`);
    }
    return Math.min(max, parsed);
  };

  return {
    page: parseValue(query.page, DEFAULT_PAGE, 1, Number.MAX_SAFE_INTEGER, "page"),
    limit: parseValue(query.limit, defaultLimit, 1, maxLimit, "limit"),
  };
}

function buildMeta(
  page: number,
  limit: number,
  total: number,
): AdminUsersMeta {
  const totalPages = total > 0 ? Math.ceil(total / limit) : 0;
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: totalPages > 0 && page < totalPages,
    hasPreviousPage: page > 1 && totalPages > 0,
  };
}

async function requireTargetUser(targetId: string) {
  const targetObjectId = parseObjectId(targetId, "user id");
  const user = await adminUsersRepository.findUserById(targetObjectId);
  if (!user) {
    throw new AdminUsersError(404, "User not found");
  }
  return { targetObjectId, user };
}

function assertNotSelf(actorId: string, targetId: string, message: string) {
  if (actorId.trim().toLowerCase() === targetId.trim().toLowerCase()) {
    throw new AdminUsersError(403, message);
  }
}

function serializeOrder(
  order: Awaited<
    ReturnType<typeof adminUsersRepository.findOrdersByUser>
  >["items"][number],
): AdminUserOrder {
  const snapshotTitle = normalizeText(order.snapshotTitle);
  const listingTitle = normalizeText(order.listingTitle);
  const snapshotImage = normalizeText(order.snapshotImage);
  const listingImage =
    Array.isArray(order.listingImages) &&
    typeof order.listingImages[0] === "string"
      ? order.listingImages[0].trim()
      : "";

  return {
    _id: order._id.toHexString(),
    orderNumber: normalizeText(order.orderNumber) || null,
    listingId: normalizeId(order.listingId) || null,
    productTitle: snapshotTitle || listingTitle || "Listing unavailable",
    productImage: snapshotImage || listingImage || null,
    amount: toNumber(order.amount),
    paymentStatus:
      normalizeText(order.effectivePaymentStatus).toLowerCase() || "unpaid",
    orderStatus:
      normalizeText(order.effectiveStatus).toLowerCase() || "pending",
    createdAt: toIsoString(order.createdAt),
  };
}

export async function listAdminUsers(query: {
  q?: unknown;
  page?: unknown;
  limit?: unknown;
}): Promise<{ items: AdminUser[]; meta: AdminUsersMeta }> {
  const { page, limit } = parsePagination(query, DEFAULT_LIMIT, MAX_LIMIT);
  const search =
    typeof query.q === "string"
      ? query.q.trim().slice(0, MAX_SEARCH_LENGTH)
      : "";

  const filter: Filter<AdminUserDocument> = {};
  if (search) {
    const pattern = escapeRegex(search);
    filter.$or = [
      { name: { $regex: pattern, $options: "i" } },
      { email: { $regex: pattern, $options: "i" } },
    ];
  }

  const skip = (page - 1) * limit;
  const [users, total] = await Promise.all([
    adminUsersRepository.findUsers(filter, skip, limit),
    adminUsersRepository.countUsers(filter),
  ]);

  return {
    items: users.map(serializeUser),
    meta: buildMeta(page, limit, total),
  };
}

export async function getAdminUserDetail(
  userId: string,
): Promise<AdminUserDetail> {
  const userObjectId = parseObjectId(userId, "user id");
  const user = await adminUsersRepository.findUserById(userObjectId);
  if (!user) {
    throw new AdminUsersError(404, "User not found");
  }

  const stats = await adminUsersRepository.getUserOrderStats(
    userObjectId.toHexString(),
  );

  return {
    ...serializeUser(user),
    address: normalizeAddress(user.address),
    stats: {
      totalOrders: stats.totalOrders,
      totalSpent: stats.totalSpent,
    },
  };
}

export async function getAdminUserOrders(
  userId: string,
  query: { page?: unknown; limit?: unknown },
): Promise<{ items: AdminUserOrder[]; meta: AdminUsersMeta }> {
  const userObjectId = parseObjectId(userId, "user id");
  const user = await adminUsersRepository.findUserById(userObjectId);
  if (!user) {
    throw new AdminUsersError(404, "User not found");
  }

  const { page, limit } = parsePagination(
    query,
    DEFAULT_ORDER_LIMIT,
    MAX_ORDER_LIMIT,
  );
  const skip = (page - 1) * limit;
  const { items, total } = await adminUsersRepository.findOrdersByUser(
    userObjectId.toHexString(),
    skip,
    limit,
  );

  return {
    items: items.map(serializeOrder),
    meta: buildMeta(page, limit, total),
  };
}

export async function updateAdminUserBanStatus(
  actorId: string,
  targetId: string,
  input: unknown,
): Promise<AdminUser> {
  assertNotSelf(actorId, targetId, "You cannot modify your own account");

  const parsed = updateBanSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new AdminUsersError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid ban status",
    );
  }

  const { targetObjectId, user } = await requireTargetUser(targetId);
  const role = normalizeRole(user.role);

  if (parsed.data.isBanned && role === "admin") {
    throw new AdminUsersError(400, "Admin accounts cannot be banned");
  }

  const updated = await adminUsersRepository.updateUserById(targetObjectId, {
    isBanned: parsed.data.isBanned,
    updatedAt: new Date(),
  });
  if (!updated) {
    throw new AdminUsersError(404, "User not found");
  }

  return serializeUser(updated);
}

export async function promoteAdminUserToSeller(
  actorId: string,
  targetId: string,
): Promise<AdminUser> {
  assertNotSelf(actorId, targetId, "You cannot change your own role");

  const { targetObjectId, user } = await requireTargetUser(targetId);
  const role = normalizeRole(user.role);

  if (role === "admin") {
    throw new AdminUsersError(400, "Admin accounts cannot be promoted");
  }
  if (role === "seller") {
    throw new AdminUsersError(400, "User is already a seller");
  }
  if (role !== "user") {
    throw new AdminUsersError(400, "Only regular users can be promoted to seller");
  }
  if (Boolean(user.isBanned)) {
    throw new AdminUsersError(400, "Banned users cannot be promoted to seller");
  }

  const now = new Date();
  const updated = await adminUsersRepository.updateUserById(targetObjectId, {
    role: "seller",
    sellerStatus: "approved",
    updatedAt: now,
  });
  if (!updated) {
    throw new AdminUsersError(404, "User not found");
  }

  await adminUsersRepository.approvePendingSellerApplications(
    targetObjectId,
    now,
  );

  return serializeUser(updated);
}

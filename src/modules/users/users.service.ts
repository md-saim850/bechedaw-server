import { ObjectId } from "mongodb";
import { usersRepository } from "./users.repository.js";
import { updateProfileSchema } from "./users.validation.js";
import type {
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

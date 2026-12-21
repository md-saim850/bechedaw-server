import { ObjectId } from "mongodb";
import { sellerProfileRepository } from "./sellerProfile.repository.js";
import { updateSellerProfileSchema } from "./sellerProfile.validation.js";
import type {
  SellerProfile,
  SellerProfileAddress,
  SellerProfileApplicationDocument,
  SellerProfileBusinessUpdate,
  SellerProfilePersonalUpdate,
  SellerProfileUserDocument,
} from "./sellerProfile.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

export class SellerProfileError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SellerProfileError";
    this.status = status;
  }
}

function parseObjectId(value: string, fieldName: string): ObjectId {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new SellerProfileError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(value);
}

function toIsoString(value: Date | string | undefined | null): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function normalizeAddress(
  value: SellerProfileUserDocument["address"],
): SellerProfileAddress {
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

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function serializeProfile(
  user: SellerProfileUserDocument,
  application: SellerProfileApplicationDocument | null,
): SellerProfile {
  return {
    id: user._id.toHexString(),
    name: normalizeText(user.name),
    email: normalizeText(user.email),
    image: normalizeText(user.image),
    phone: normalizeText(user.phone),
    address: normalizeAddress(user.address),
    role: normalizeText(user.role) || "seller",
    sellerStatus: normalizeText(user.sellerStatus) || "none",
    emailVerified: Boolean(user.emailVerified),
    createdAt: toIsoString(user.createdAt),
    updatedAt: toIsoString(user.updatedAt),
    business: {
      businessName: normalizeText(application?.businessName),
      description: normalizeText(application?.description),
      phone: normalizeText(application?.phone),
      address: normalizeText(application?.address),
      logo: normalizeText(application?.logo),
      status: normalizeText(application?.status) || "none",
      updatedAt: toIsoString(application?.updatedAt ?? user.updatedAt),
    },
  };
}

export async function getSellerProfile(userId: string): Promise<SellerProfile> {
  const userObjectId = parseObjectId(userId, "user id");
  const user = await sellerProfileRepository.findUserById(userObjectId);
  if (!user) {
    throw new SellerProfileError(404, "User not found");
  }

  const application =
    await sellerProfileRepository.findApplicationByUserId(userObjectId);
  return serializeProfile(user, application);
}

export async function updateSellerProfile(
  userId: string,
  input: unknown,
): Promise<SellerProfile> {
  const userObjectId = parseObjectId(userId, "user id");
  const parsed = updateSellerProfileSchema.safeParse(input ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const message =
      issue?.code === "unrecognized_keys"
        ? "Only profile fields can be updated."
        : issue?.message || "Invalid profile data";
    throw new SellerProfileError(400, message);
  }

  const user = await sellerProfileRepository.findUserById(userObjectId);
  if (!user) {
    throw new SellerProfileError(404, "User not found");
  }

  const data = parsed.data;
  const personalFields: SellerProfilePersonalUpdate = {};

  if (data.name !== undefined) personalFields.name = data.name;
  if (data.image !== undefined) personalFields.image = data.image;
  if (data.phone !== undefined) personalFields.phone = data.phone;

  if (data.address !== undefined) {
    const current = normalizeAddress(user.address);
    personalFields.address = {
      division: data.address.division ?? current.division,
      district: data.address.district ?? current.district,
      area: data.address.area ?? current.area,
      fullAddress: data.address.fullAddress ?? current.fullAddress,
    };
  }

  const businessFields: SellerProfileBusinessUpdate = {};
  if (data.business) {
    if (data.business.businessName !== undefined) {
      businessFields.businessName = data.business.businessName;
    }
    if (data.business.description !== undefined) {
      businessFields.description = data.business.description;
    }
    if (data.business.phone !== undefined) {
      businessFields.phone = data.business.phone;
    }
    if (data.business.address !== undefined) {
      businessFields.address = data.business.address;
    }
  }

  const hasPersonalFields = Object.keys(personalFields).length > 0;
  const hasBusinessFields = Object.keys(businessFields).length > 0;

  if (!hasPersonalFields && !hasBusinessFields) {
    throw new SellerProfileError(400, "No profile fields to update");
  }

  let applicationId: ObjectId | null = null;
  if (hasBusinessFields) {
    const application =
      await sellerProfileRepository.findApplicationByUserId(userObjectId);
    if (!application?._id) {
      throw new SellerProfileError(
        404,
        "Seller business profile not found",
      );
    }
    applicationId = application._id;
  }

  if (hasPersonalFields) {
    await sellerProfileRepository.updateUserProfile(
      userObjectId,
      personalFields,
    );
  }

  if (hasBusinessFields && applicationId) {
    await sellerProfileRepository.updateBusinessProfile(
      applicationId,
      businessFields,
    );
  }

  return getSellerProfile(userId);
}

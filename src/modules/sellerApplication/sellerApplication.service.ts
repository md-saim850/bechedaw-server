import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ObjectId } from "mongodb";
import { sellerApplicationRepository } from "./sellerApplication.repository.js";
import {
  adminReviewSchema,
  sellerApplicationSchema,
} from "./sellerApplication.validation.js";
import type {
  AdminReviewInput,
  AdminSellerApplicationRecord,
  SellerApplicationDocument,
  SellerApplicationInput,
  SellerApplicationRecord,
  UploadedSellerDocument,
} from "./sellerApplication.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const MAX_DOCUMENT_SIZE = 5 * 1024 * 1024;
const DOCUMENT_URL_PREFIX = "/api/seller-applications/documents/";
const ALLOWED_DOCUMENT_TYPES: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};
const DOCUMENT_MIME_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};
const STORED_FILENAME_PATTERN = /^[a-f0-9-]+\.(pdf|jpg|png|webp)$/i;

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const DOCUMENT_UPLOAD_DIR = path.resolve(
  currentDirectory,
  "../../../uploads/seller-documents",
);

export class SellerApplicationError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SellerApplicationError";
    this.status = status;
  }
}

export type SellerDocumentFile = {
  buffer: Buffer;
  mimeType: string;
  filename: string;
};

function parseObjectId(value: string, fieldName: string) {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new SellerApplicationError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(value);
}

function toIsoString(value: Date | string | undefined): string {
  if (!value) return new Date(0).toISOString();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? new Date(0).toISOString()
    : date.toISOString();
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
  document: SellerApplicationDocument,
): SellerApplicationRecord {
  const id = document._id ? document._id.toHexString() : "";
  return {
    _id: id,
    userId: document.userId.toHexString(),
    businessName: document.businessName,
    description: document.description,
    address: document.address,
    phone: document.phone,
    logo: document.logo ?? "",
    documentUrl: document.documentUrl,
    status: document.status,
    rejectionReason: document.rejectionReason ?? null,
    approvedAt: toNullableIsoString(document.approvedAt),
    approvedBy: toNullableIdString(document.approvedBy),
    rejectedAt: toNullableIsoString(document.rejectedAt),
    rejectedBy: toNullableIdString(document.rejectedBy),
    createdAt: toIsoString(document.createdAt),
    updatedAt: toIsoString(document.updatedAt),
  };
}

function parseApplicationInput(input: SellerApplicationInput): SellerApplicationInput {
  const parsed = sellerApplicationSchema.safeParse(input);
  if (!parsed.success) {
    throw new SellerApplicationError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid application details",
    );
  }
  return {
    businessName: parsed.data.businessName,
    description: parsed.data.description,
    address: parsed.data.address,
    phone: parsed.data.phone,
    logo: parsed.data.logo ?? "",
  };
}

function validateDocumentFile(file: UploadedSellerDocument) {
  if (!ALLOWED_DOCUMENT_TYPES[file.mimetype]) {
    throw new SellerApplicationError(
      400,
      "Verification document must be a PDF, JPG, PNG or WebP file",
    );
  }
  if (file.size <= 0 || file.buffer.length <= 0) {
    throw new SellerApplicationError(400, "Verification document is empty");
  }
  if (file.size > MAX_DOCUMENT_SIZE) {
    throw new SellerApplicationError(
      400,
      "Verification document must be 5MB or smaller",
    );
  }
}

async function storeDocument(file: UploadedSellerDocument): Promise<string> {
  validateDocumentFile(file);
  const extension = ALLOWED_DOCUMENT_TYPES[file.mimetype];
  const filename = `${randomUUID()}${extension}`;
  await mkdir(DOCUMENT_UPLOAD_DIR, { recursive: true });
  await writeFile(path.join(DOCUMENT_UPLOAD_DIR, filename), file.buffer);
  return `${DOCUMENT_URL_PREFIX}${filename}`;
}

function getStoredPathFromUrl(documentUrl: string): string | null {
  if (!documentUrl.startsWith(DOCUMENT_URL_PREFIX)) return null;
  const filename = documentUrl.slice(DOCUMENT_URL_PREFIX.length);
  if (!STORED_FILENAME_PATTERN.test(filename)) return null;
  return path.join(DOCUMENT_UPLOAD_DIR, filename);
}

async function deleteStoredDocument(documentUrl: string) {
  const storedPath = getStoredPathFromUrl(documentUrl);
  if (!storedPath) return;
  try {
    await unlink(storedPath);
  } catch {
    // Best-effort cleanup; ignore missing files.
  }
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as Error & { code?: number }).code === 11000
  );
}

async function requireAdmin(adminId: string) {
  const adminObjectId = parseObjectId(adminId, "user id");
  const admin = await sellerApplicationRepository.findUserById(adminObjectId);
  if (!admin || admin.role !== "admin") {
    throw new SellerApplicationError(
      403,
      "Only admins can manage seller applications",
    );
  }
  return adminObjectId;
}

export async function getMyApplication(userId: string) {
  const userObjectId = parseObjectId(userId, "user id");
  const application = await sellerApplicationRepository.findByUserId(
    userObjectId,
  );
  return application ? serializeApplication(application) : null;
}

export async function submitApplication(
  userId: string,
  input: SellerApplicationInput,
  documentFile?: UploadedSellerDocument,
) {
  const userObjectId = parseObjectId(userId, "user id");
  const details = parseApplicationInput(input);

  if (!documentFile) {
    throw new SellerApplicationError(
      400,
      "Verification document is required",
    );
  }
  validateDocumentFile(documentFile);

  await sellerApplicationRepository.ensureIndexes();

  const existing = await sellerApplicationRepository.findByUserId(userObjectId);
  if (existing) {
    if (existing.status === "pending") {
      throw new SellerApplicationError(
        409,
        "You already have a pending seller application",
      );
    }
    if (existing.status === "approved") {
      throw new SellerApplicationError(
        409,
        "You are already an approved seller",
      );
    }
    throw new SellerApplicationError(
      409,
      "Your previous application was rejected. Please update and resubmit it.",
    );
  }

  const documentUrl = await storeDocument(documentFile);
  const now = new Date();
  const document: SellerApplicationDocument = {
    userId: userObjectId,
    businessName: details.businessName,
    description: details.description,
    address: details.address,
    phone: details.phone,
    ...(details.logo ? { logo: details.logo } : {}),
    documentUrl,
    status: "pending",
    rejectionReason: null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const created = await sellerApplicationRepository.insert(document);
    await sellerApplicationRepository.updateUserSellerFields(userObjectId, {
      sellerStatus: "pending",
    });
    return serializeApplication(created);
  } catch (error) {
    await deleteStoredDocument(documentUrl);
    if (isDuplicateKeyError(error)) {
      throw new SellerApplicationError(
        409,
        "You already have a seller application",
      );
    }
    throw error;
  }
}

export async function updateApplication(
  userId: string,
  applicationId: string,
  input: SellerApplicationInput,
  documentFile?: UploadedSellerDocument,
) {
  const userObjectId = parseObjectId(userId, "user id");
  const applicationObjectId = parseObjectId(applicationId, "application id");
  const details = parseApplicationInput(input);

  if (documentFile) validateDocumentFile(documentFile);

  const application = await sellerApplicationRepository.findById(
    applicationObjectId,
  );
  if (!application || String(application.userId) !== userId) {
    throw new SellerApplicationError(404, "Application not found");
  }

  if (application.status === "pending") {
    throw new SellerApplicationError(
      409,
      "Your application is already pending review",
    );
  }
  if (application.status === "approved") {
    throw new SellerApplicationError(
      409,
      "Approved seller applications cannot be modified",
    );
  }

  if (!documentFile && !application.documentUrl) {
    throw new SellerApplicationError(
      400,
      "Verification document is required",
    );
  }

  let newDocumentUrl: string | null = null;
  try {
    if (documentFile) {
      newDocumentUrl = await storeDocument(documentFile);
    }

    const now = new Date();
    const updated = await sellerApplicationRepository.updateById(
      applicationObjectId,
      {
        businessName: details.businessName,
        description: details.description,
        address: details.address,
        phone: details.phone,
        ...(details.logo ? { logo: details.logo } : { logo: "" }),
        documentUrl: newDocumentUrl ?? application.documentUrl,
        status: "pending",
        rejectionReason: null,
        approvedAt: null,
        approvedBy: null,
        rejectedAt: null,
        rejectedBy: null,
        updatedAt: now,
      },
    );
    if (!updated) {
      throw new SellerApplicationError(404, "Application not found");
    }

    await sellerApplicationRepository.updateUserSellerFields(userObjectId, {
      sellerStatus: "pending",
    });

    if (newDocumentUrl && newDocumentUrl !== application.documentUrl) {
      await deleteStoredDocument(application.documentUrl);
    }

    return serializeApplication(updated);
  } catch (error) {
    if (newDocumentUrl) await deleteStoredDocument(newDocumentUrl);
    throw error;
  }
}

export async function reviewApplication(
  adminId: string,
  applicationId: string,
  input: AdminReviewInput,
) {
  const adminObjectId = await requireAdmin(adminId);
  const applicationObjectId = parseObjectId(applicationId, "application id");

  const parsed = adminReviewSchema.safeParse(input);
  if (!parsed.success) {
    throw new SellerApplicationError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid review details",
    );
  }

  const application = await sellerApplicationRepository.findById(
    applicationObjectId,
  );
  if (!application) {
    throw new SellerApplicationError(404, "Application not found");
  }
  if (application.status !== "pending") {
    throw new SellerApplicationError(
      409,
      application.status === "approved"
        ? "Seller application has already been approved"
        : application.status === "rejected"
          ? parsed.data.status === "approved"
            ? "Rejected sellers must submit a new application before approval"
            : "Seller application has already been rejected"
          : "Only pending applications can be reviewed",
    );
  }
  if (application.userId.equals(adminObjectId)) {
    throw new SellerApplicationError(
      403,
      "You cannot review your own application",
    );
  }

  const applicant = await sellerApplicationRepository.findUserById(
    application.userId,
  );
  if (!applicant) {
    throw new SellerApplicationError(404, "Applicant account not found");
  }
  if (String(applicant.role ?? "").trim().toLowerCase() === "admin") {
    throw new SellerApplicationError(403, "Admin accounts cannot be changed by seller application review");
  }
  if (Boolean(applicant.isBanned)) {
    throw new SellerApplicationError(
      400,
      "Banned accounts cannot be reviewed",
    );
  }

  const now = new Date();
  const approved = parsed.data.status === "approved";
  const applicantRole = String(applicant.role ?? "")
    .trim()
    .toLowerCase();
  const applicantSellerStatus = String(applicant.sellerStatus ?? "")
    .trim()
    .toLowerCase();
  const alreadyApproved =
    applicantRole === "seller" &&
    (applicantSellerStatus === "approved" || !applicantSellerStatus);
  if (approved && alreadyApproved) {
    throw new SellerApplicationError(409, "Seller is already approved");
  }

  const reviewFields: Partial<SellerApplicationDocument> = approved
    ? {
        status: "approved",
        rejectionReason: null,
        approvedAt: now,
        approvedBy: adminObjectId,
        rejectedAt: null,
        rejectedBy: null,
        updatedAt: now,
      }
    : {
        status: "rejected",
        rejectionReason: (parsed.data.rejectionReason ?? "").trim(),
        approvedAt: null,
        approvedBy: null,
        rejectedAt: now,
        rejectedBy: adminObjectId,
        updatedAt: now,
      };

  const updated = await sellerApplicationRepository.reviewPendingById(
    applicationObjectId,
    reviewFields,
  );
  if (!updated) {
    throw new SellerApplicationError(
      409,
      "Only pending applications can be reviewed",
    );
  }

  try {
    const userUpdate = await sellerApplicationRepository.updateUserSellerFields(
      application.userId,
      approved
        ? { role: "seller", sellerStatus: "approved" }
        : { sellerStatus: "rejected" },
    );
    if (!userUpdate || userUpdate.matchedCount !== 1) {
      throw new SellerApplicationError(404, "Applicant account not found");
    }
  } catch (error) {
    // Keep the application and user record consistent if the user update fails.
    await sellerApplicationRepository
      .updateById(applicationObjectId, {
        status: application.status,
        rejectionReason: application.rejectionReason ?? null,
        approvedAt: application.approvedAt ?? null,
        approvedBy: application.approvedBy ?? null,
        rejectedAt: application.rejectedAt ?? null,
        rejectedBy: application.rejectedBy ?? null,
        updatedAt: application.updatedAt,
      })
      .catch(() => undefined);
    throw error;
  }

  return serializeApplication(updated);
}

export async function listApplications(adminId: string) {
  await requireAdmin(adminId);
  const applications = await sellerApplicationRepository.findAll();
  return applications.map(serializeApplication);
}

function serializeAdminApplication(
  document: SellerApplicationDocument & {
    _user?: { name?: string; email?: string; phone?: string };
  },
): AdminSellerApplicationRecord {
  return {
    ...serializeApplication(document),
    businessDescription: document.description,
    nidOrDocument: document.documentUrl,
    applicant: {
      name: document._user?.name?.trim() ?? "",
      email: document._user?.email?.trim() ?? "",
      phone: document._user?.phone?.trim() || document.phone || "",
    },
  };
}

export async function listAdminApplications(
  adminId: string,
  query: { status?: string; q?: string; page?: string; limit?: string },
) {
  await requireAdmin(adminId);
  const status = query.status?.trim();
  if (status && !["pending", "approved", "rejected"].includes(status)) {
    throw new SellerApplicationError(400, "Invalid application status");
  }
  const page = Math.max(1, Number.parseInt(query.page ?? "1", 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit ?? "10", 10) || 10));
  const result = await sellerApplicationRepository.findAdminPage({
    status,
    q: (query.q ?? "").trim().slice(0, 120),
    skip: (page - 1) * limit,
    limit,
  });
  const totalPages = Math.ceil(result.total / limit);
  return {
    items: result.items.map(serializeAdminApplication),
    meta: {
      page,
      limit,
      total: result.total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
    },
  };
}

export async function getAdminApplication(adminId: string, applicationId: string) {
  await requireAdmin(adminId);
  const id = parseObjectId(applicationId, "application id");
  const application = await sellerApplicationRepository.findAdminById(id);
  if (!application) throw new SellerApplicationError(404, "Application not found");
  return serializeAdminApplication(application);
}

export async function getApplicationDocument(
  userId: string,
  filename: string,
): Promise<SellerDocumentFile> {
  if (!STORED_FILENAME_PATTERN.test(filename)) {
    throw new SellerApplicationError(404, "Document not found");
  }

  const documentUrl = `${DOCUMENT_URL_PREFIX}${filename}`;
  const application =
    await sellerApplicationRepository.findDocumentByUrl(documentUrl);
  if (!application) {
    throw new SellerApplicationError(404, "Document not found");
  }

  if (application.userId.toHexString() !== userId) {
    const user = await sellerApplicationRepository.findUserById(
      new ObjectId(userId),
    );
    if (!user || user.role !== "admin") {
      throw new SellerApplicationError(
        403,
        "You are not allowed to access this document",
      );
    }
  }

  const storedPath = getStoredPathFromUrl(documentUrl);
  if (!storedPath) {
    throw new SellerApplicationError(404, "Document not found");
  }

  try {
    const buffer = await readFile(storedPath);
    const extension = path.extname(filename).toLowerCase();
    const mimeType =
      DOCUMENT_MIME_BY_EXTENSION[extension] ?? "application/octet-stream";
    return { buffer, mimeType, filename };
  } catch {
    throw new SellerApplicationError(404, "Document not found");
  }
}

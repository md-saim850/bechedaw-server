import type { Request, Response } from "express";
import {
  getApplicationDocument,
  getAdminApplication,
  getMyApplication,
  listAdminApplications,
  listApplications,
  reviewApplication,
  SellerApplicationError,
  submitApplication,
  updateApplication,
} from "./sellerApplication.service.js";
import type { UploadedSellerDocument } from "./sellerApplication.types.js";
import { adminReviewSchema } from "./sellerApplication.validation.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof SellerApplicationError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error("Seller application request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process seller application request" });
}

function mapUploadedFile(file?: Express.Multer.File): UploadedSellerDocument | undefined {
  if (!file) return undefined;
  return {
    buffer: file.buffer,
    mimetype: file.mimetype,
    size: file.size,
    originalname: file.originalname,
  };
}

function getInput(req: Request) {
  const body = (req.body ?? {}) as Record<string, unknown>;
  return {
    businessName:
      typeof body.businessName === "string" ? body.businessName : "",
    description: typeof body.description === "string" ? body.description : "",
    address: typeof body.address === "string" ? body.address : "",
    phone: typeof body.phone === "string" ? body.phone : "",
    logo: typeof body.logo === "string" ? body.logo : "",
  };
}

export async function getMyApplicationController(req: Request, res: Response) {
  try {
    const application = await getMyApplication(req.user!.id);
    return res.json({ data: application });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getAdminApplicationController(req: Request, res: Response) {
  try {
    const application = await getAdminApplication(
      req.user!.id,
      String(req.params.id ?? ""),
    );
    return res.json({ data: application });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function createApplicationController(req: Request, res: Response) {
  try {
    const application = await submitApplication(
      req.user!.id,
      getInput(req),
      mapUploadedFile(req.file),
    );
    return res.status(201).json({ data: application });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function updateApplicationController(req: Request, res: Response) {
  try {
    const application = await updateApplication(
      req.user!.id,
      String(req.params.id ?? ""),
      getInput(req),
      mapUploadedFile(req.file),
    );
    return res.json({ data: application });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function reviewApplicationController(req: Request, res: Response) {
  try {
    const parsed = adminReviewSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        message:
          parsed.error.issues[0]?.message ?? "Invalid application review",
      });
    }
    const reviewed = await reviewApplication(
      req.user!.id,
      String(req.params.id ?? ""),
      parsed.data,
    );
    const application = await getAdminApplication(
      req.user!.id,
      reviewed._id,
    );
    return res.json({ data: application });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function listApplicationsController(req: Request, res: Response) {
  try {
    const applications = await listApplications(req.user!.id);
    return res.json({ data: applications });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function listAdminApplicationsController(req: Request, res: Response) {
  try {
    const result = await listAdminApplications(req.user!.id, {
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      q: typeof req.query.q === "string" ? req.query.q : undefined,
      page: typeof req.query.page === "string" ? req.query.page : undefined,
      limit: typeof req.query.limit === "string" ? req.query.limit : undefined,
    });
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getApplicationDocumentController(
  req: Request,
  res: Response,
) {
  try {
    const document = await getApplicationDocument(
      req.user!.id,
      String(req.params.filename ?? ""),
    );
    res.setHeader("Content-Type", document.mimeType);
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${document.filename}"`,
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.send(document.buffer);
  } catch (error) {
    return handleError(res, error);
  }
}

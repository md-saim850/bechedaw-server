import type { Request, Response } from "express";
import {
  AdminSellersError,
  approveAdminSeller,
  getAdminSellerDetail,
  getAdminSellerDocument,
  getAdminSellerListings,
  getAdminSellerSales,
  listAdminSellers,
  reviewAdminSellerApplication,
  updateAdminSellerBanStatus,
  updateAdminSellerSuspension,
} from "./adminSellers.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof AdminSellersError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error("Admin sellers request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process admin sellers request" });
}

function readParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export async function listSellersController(req: Request, res: Response) {
  try {
    const result = await listAdminSellers({
      q: req.query.q,
      status: req.query.status,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getSellerDetailController(req: Request, res: Response) {
  try {
    const seller = await getAdminSellerDetail(readParam(req.params.id));
    return res.json({ data: seller });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getSellerDocumentController(req: Request, res: Response) {
  try {
    const document = await getAdminSellerDocument(
      req.user!.id,
      readParam(req.params.id),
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

export async function getSellerListingsController(
  req: Request,
  res: Response,
) {
  try {
    const result = await getAdminSellerListings(readParam(req.params.id), {
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getSellerSalesController(req: Request, res: Response) {
  try {
    const result = await getAdminSellerSales(readParam(req.params.id), {
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function approveSellerController(req: Request, res: Response) {
  try {
    const seller = await approveAdminSeller(
      req.user!.id,
      readParam(req.params.id),
    );
    return res.json({ data: seller });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function reviewSellerController(req: Request, res: Response) {
  try {
    const seller = await reviewAdminSellerApplication(
      req.user!.id,
      readParam(req.params.id),
      req.body,
    );
    return res.json({ data: seller });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function updateSellerSuspensionController(
  req: Request,
  res: Response,
) {
  try {
    const seller = await updateAdminSellerSuspension(
      req.user!.id,
      readParam(req.params.id),
      req.body,
    );
    return res.json({ data: seller });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function updateSellerBanController(req: Request, res: Response) {
  try {
    const seller = await updateAdminSellerBanStatus(
      req.user!.id,
      readParam(req.params.id),
      req.body,
    );
    return res.json({ data: seller });
  } catch (error) {
    return handleError(res, error);
  }
}

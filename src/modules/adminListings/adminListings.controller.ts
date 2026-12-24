import type { Request, Response } from "express";
import {
  AdminListingsError,
  featureAdminListing,
  getAdminListingDetail,
  listAdminListings,
  removeAdminListing,
  reviewAdminListing,
} from "./adminListings.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof AdminListingsError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error("Admin listings request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process admin listings request" });
}

function readParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export async function listListingsController(req: Request, res: Response) {
  try {
    const result = await listAdminListings({
      q: req.query.q,
      status: req.query.status,
      categoryId: req.query.categoryId,
      sort: req.query.sort,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getListingDetailController(req: Request, res: Response) {
  try {
    const listing = await getAdminListingDetail(readParam(req.params.id));
    return res.json({ data: listing });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function reviewListingController(req: Request, res: Response) {
  try {
    const listing = await reviewAdminListing(
      readParam(req.params.id),
      req.body,
    );
    return res.json({ data: listing });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function featureListingController(req: Request, res: Response) {
  try {
    const listing = await featureAdminListing(
      readParam(req.params.id),
      req.body,
    );
    return res.json({ data: listing });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function removeListingController(req: Request, res: Response) {
  try {
    const result = await removeAdminListing(readParam(req.params.id));
    return res.json({ data: result });
  } catch (error) {
    return handleError(res, error);
  }
}

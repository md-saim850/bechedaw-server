import type { Request, Response } from "express";
import {
  SellerListingError,
  createSellerListing as createSellerListingService,
  deleteSellerListing,
  getListingCategories,
  getSellerListing,
  getSellerListings,
  updateSellerListing as updateSellerListingService,
} from "./sellerListing.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof SellerListingError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error("Seller listings request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to load seller listings" });
}

export async function listSellerListings(req: Request, res: Response) {
  try {
    const result = await getSellerListings(
      req.user!.id,
      req.query as Record<string, unknown>,
    );

    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

function readParam(value: string | string[]): string {
  return Array.isArray(value) ? value[0] ?? "" : value;
}

export async function getSellerListingById(req: Request, res: Response) {
  try {
    const listing = await getSellerListing(
      req.user!.id,
      readParam(req.params.id),
    );
    return res.json({ data: listing });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function removeSellerListing(req: Request, res: Response) {
  try {
    const result = await deleteSellerListing(
      req.user!.id,
      readParam(req.params.id),
    );
    return res.json({ data: result });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function listSellerListingCategories(
  _req: Request,
  res: Response,
) {
  try {
    const categories = await getListingCategories();
    return res.json({ data: categories });
  } catch (error) {
    console.error("Seller listing categories request failed", error);
    return res
      .status(500)
      .json({ message: "Unable to load categories" });
  }
}

export async function createSellerListing(req: Request, res: Response) {
  try {
    const listing = await createSellerListingService(
      req.user!.id,
      req.body as unknown,
    );
    return res.status(201).json({ data: listing });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function updateSellerListing(req: Request, res: Response) {
  try {
    const listing = await updateSellerListingService(
      req.user!.id,
      readParam(req.params.id),
      req.body as unknown,
    );
    return res.json({ data: listing });
  } catch (error) {
    return handleError(res, error);
  }
}

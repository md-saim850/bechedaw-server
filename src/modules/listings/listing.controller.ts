import type { Request, Response } from "express";
import {
  ListingError,
  browseListing,
  browseListings,
  getFeaturedListings as fetchFeaturedListings,
  getPublicCategories as fetchPublicCategories,
} from "./listing.service.js";

function handleError(res: Response, error: unknown, action: string) {
  if (error instanceof ListingError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error(error);
  return res.status(500).json({ message: `Unable to load ${action}` });
}

export async function getListings(req: Request, res: Response) {
  try {
    const result = await browseListings(req.query as Record<string, unknown>);

    res.json({
      data: result.items,
      meta: { page: result.page, limit: result.limit },
    });
  } catch (error) {
    return handleError(res, error, "listings");
  }
}

export async function getFeaturedListings(req: Request, res: Response) {
  try {
    const items = await fetchFeaturedListings(req.query.limit);
    res.json({ data: items });
  } catch (error) {
    return handleError(res, error, "featured listings");
  }
}

export async function getPublicCategories(_req: Request, res: Response) {
  try {
    const items = await fetchPublicCategories();
    res.json({ data: items });
  } catch (error) {
    return handleError(res, error, "categories");
  }
}

export const getListing = async (req: Request, res: Response) => {
  try {
    const result = await browseListing(req.params.id);

    res.json({ data: result });
  } catch (error) {
    return handleError(res, error, "listing");
  }
};

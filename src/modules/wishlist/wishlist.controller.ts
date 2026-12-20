import type { Request, Response } from "express";
import {
  addToWishlist,
  getWishlist,
  removeFromWishlist,
  WishlistError,
} from "./wishlist.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof WishlistError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error("Wishlist request failed", error);
  return res.status(500).json({ message: "Unable to process wishlist request" });
}

export async function listWishlist(req: Request, res: Response) {
  try {
    const items = await getWishlist(req.user!.id);
    return res.json({ data: items });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function addWishlistItem(req: Request, res: Response) {
  try {
    const listingId = String(req.params.listingId ?? "");
    const item = await addToWishlist(req.user!.id, listingId);
    return res.status(201).json({ data: item });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function removeWishlistItem(req: Request, res: Response) {
  try {
    const listingId = String(req.params.listingId ?? "");
    const result = await removeFromWishlist(req.user!.id, listingId);
    return res.json({ data: result });
  } catch (error) {
    return handleError(res, error);
  }
}

import type { Request, Response } from "express";
import {
  SellerProfileError,
  getSellerProfile,
  updateSellerProfile,
} from "./sellerProfile.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof SellerProfileError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error("Seller profile request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process seller profile request" });
}

export async function getSellerProfileController(req: Request, res: Response) {
  try {
    const profile = await getSellerProfile(req.user!.id);
    return res.json({ data: profile });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function updateSellerProfileController(
  req: Request,
  res: Response,
) {
  try {
    const profile = await updateSellerProfile(req.user!.id, req.body);
    return res.json({ data: profile });
  } catch (error) {
    return handleError(res, error);
  }
}

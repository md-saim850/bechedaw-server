import type { Request, Response } from "express";
import {
  SellerPurchasesError,
  getSellerPurchase,
  getSellerPurchases as getSellerPurchasesService,
} from "./sellerPurchases.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof SellerPurchasesError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error("Seller purchases request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process seller purchases request" });
}

function readParam(value: string | string[]): string {
  return Array.isArray(value) ? value[0] ?? "" : value;
}

export async function getSellerPurchases(req: Request, res: Response) {
  try {
    const result = await getSellerPurchasesService(
      req.user!.id,
      req.query as Record<string, unknown>,
    );

    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getSellerPurchaseById(req: Request, res: Response) {
  try {
    const purchase = await getSellerPurchase(
      req.user!.id,
      readParam(req.params.id),
    );
    return res.json({ data: purchase });
  } catch (error) {
    return handleError(res, error);
  }
}

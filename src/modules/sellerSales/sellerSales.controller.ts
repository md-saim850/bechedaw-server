import type { Request, Response } from "express";
import {
  SellerSalesError,
  getSellerSale,
  getSellerSales as getSellerSalesService,
  updateSellerSaleStatus as updateSellerSaleStatusService,
} from "./sellerSales.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof SellerSalesError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error("Seller sales request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process seller sales request" });
}

function readParam(value: string | string[]): string {
  return Array.isArray(value) ? value[0] ?? "" : value;
}

export async function getSellerSales(req: Request, res: Response) {
  try {
    const result = await getSellerSalesService(
      req.user!.id,
      req.query as Record<string, unknown>,
    );

    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getSellerSaleById(req: Request, res: Response) {
  try {
    const sale = await getSellerSale(req.user!.id, readParam(req.params.id));
    return res.json({ data: sale });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function updateSellerSaleStatus(req: Request, res: Response) {
  try {
    const sale = await updateSellerSaleStatusService(
      req.user!.id,
      readParam(req.params.id),
      req.body as unknown,
    );
    return res.json({ data: sale });
  } catch (error) {
    return handleError(res, error);
  }
}

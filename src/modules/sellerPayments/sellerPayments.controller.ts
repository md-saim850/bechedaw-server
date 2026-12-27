import type { Request, Response } from "express";
import {
  SellerPaymentsError,
  getSellerPayments as getSellerPaymentsService,
} from "./sellerPayments.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof SellerPaymentsError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error("Seller payments request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process seller payments request" });
}

export async function getSellerPaymentsController(
  req: Request,
  res: Response,
) {
  try {
    const result = await getSellerPaymentsService(
      req.user!.id,
      req.query as Record<string, unknown>,
    );

    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

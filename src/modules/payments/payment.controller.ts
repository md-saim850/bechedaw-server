import type { Request, Response } from "express";
import { createListingCheckout } from "./payment.service.js";
export async function checkout(req: Request, res: Response) {
  try {
    const { listingId, shippingAddress } = req.body as {
      listingId?: string;
      shippingAddress?: string;
    };
    if (!listingId || !shippingAddress?.trim())
      return res
        .status(400)
        .json({ message: "listingId and shippingAddress are required" });
    const result = await createListingCheckout(
      listingId,
      req.user!.id,
      req.user!.email,
      shippingAddress,
    );
    res.status(201).json({ data: result });
  } catch (e) {
    res
      .status(400)
      .json({
        message:
          e instanceof Error ? e.message : "Checkout could not be created",
      });
  }
}

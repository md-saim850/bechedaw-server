import type { Request, Response } from "express";
import {
  BuyerOrdersError,
  confirmBuyerOrderDelivery as confirmBuyerOrderDeliveryService,
  getBuyerOrder as getBuyerOrderService,
  getBuyerOrders as getBuyerOrdersService,
} from "./orders.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof BuyerOrdersError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error("Buyer orders request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process buyer orders request" });
}

function readParam(value: string | string[]): string {
  return Array.isArray(value) ? value[0] ?? "" : value;
}

export async function getBuyerOrders(req: Request, res: Response) {
  try {
    const orders = await getBuyerOrdersService(req.user!.id);
    return res.json({ data: orders });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getBuyerOrderById(req: Request, res: Response) {
  try {
    const order = await getBuyerOrderService(
      req.user!.id,
      readParam(req.params.id),
    );
    return res.json({ data: order });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function confirmBuyerOrderDelivery(req: Request, res: Response) {
  try {
    const order = await confirmBuyerOrderDeliveryService(
      req.user!.id,
      readParam(req.params.id),
    );
    return res.json({ data: order });
  } catch (error) {
    return handleError(res, error);
  }
}

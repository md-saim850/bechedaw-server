import type { Request, Response } from "express";
import {
  AdminOrdersError,
  getAdminOrder,
  listAdminOrders,
  refundAdminOrder,
} from "./adminOrders.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof AdminOrdersError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error("Admin orders request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process admin orders request" });
}

function readParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export async function listOrdersController(req: Request, res: Response) {
  try {
    const result = await listAdminOrders(req.query as Record<string, unknown>);
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getOrderDetailController(req: Request, res: Response) {
  try {
    const order = await getAdminOrder(readParam(req.params.id));
    return res.json({ data: order });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function refundOrderController(req: Request, res: Response) {
  try {
    const order = await refundAdminOrder(
      readParam(req.params.id),
      req.user!.id,
      req.body,
    );
    return res.json({ data: order });
  } catch (error) {
    return handleError(res, error);
  }
}

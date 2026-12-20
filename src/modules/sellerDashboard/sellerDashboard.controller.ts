import type { Request, Response } from "express";
import {
  getSellerDashboardStats,
  getSellerRecentOrders,
  SellerDashboardError,
} from "./sellerDashboard.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof SellerDashboardError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error("Seller dashboard request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to load seller dashboard" });
}

export async function getDashboardStats(req: Request, res: Response) {
  try {
    const data = await getSellerDashboardStats(req.user!.id);
    return res.json({ data });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getRecentOrders(req: Request, res: Response) {
  try {
    const orders = await getSellerRecentOrders(req.user!.id);
    return res.json({ data: orders });
  } catch (error) {
    return handleError(res, error);
  }
}

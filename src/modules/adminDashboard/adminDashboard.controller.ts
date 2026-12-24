import type { Request, Response } from "express";
import {
  AdminDashboardError,
  getAdminDashboardStats,
  getAdminRecentOrders,
  getAdminRecentSellerApplications,
} from "./adminDashboard.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof AdminDashboardError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error("Admin dashboard request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to load admin dashboard" });
}

export async function getDashboardStats(req: Request, res: Response) {
  try {
    const data = await getAdminDashboardStats(req.query.months);
    return res.json({ data });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getRecentOrders(req: Request, res: Response) {
  try {
    const orders = await getAdminRecentOrders(req.query.limit);
    return res.json({ data: orders });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getRecentSellerApplications(
  req: Request,
  res: Response,
) {
  try {
    const applications = await getAdminRecentSellerApplications(
      req.query.limit,
    );
    return res.json({ data: applications });
  } catch (error) {
    return handleError(res, error);
  }
}

import type { Request, Response } from "express";
import {
  AdminUsersError,
  getAdminUserDetail,
  getAdminUserOrders,
  listAdminUsers,
  promoteAdminUserToSeller,
  updateAdminUserBanStatus,
} from "./adminUsers.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof AdminUsersError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error("Admin users request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process admin users request" });
}

export async function listUsersController(req: Request, res: Response) {
  try {
    const result = await listAdminUsers({
      q: req.query.q,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getUserDetailController(req: Request, res: Response) {
  try {
    const user = await getAdminUserDetail(String(req.params.id ?? ""));
    return res.json({ data: user });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getUserOrdersController(req: Request, res: Response) {
  try {
    const result = await getAdminUserOrders(String(req.params.id ?? ""), {
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function updateUserBanController(req: Request, res: Response) {
  try {
    const user = await updateAdminUserBanStatus(
      req.user!.id,
      String(req.params.id ?? ""),
      req.body,
    );
    return res.json({ data: user });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function promoteUserController(req: Request, res: Response) {
  try {
    const user = await promoteAdminUserToSeller(
      req.user!.id,
      String(req.params.id ?? ""),
    );
    return res.json({ data: user });
  } catch (error) {
    return handleError(res, error);
  }
}

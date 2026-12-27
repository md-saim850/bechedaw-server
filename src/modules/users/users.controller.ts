import type { Request, Response } from "express";
import {
  getBuyerDashboardOverview,
  getMyProfile,
  updateMyProfile,
  UserProfileError,
} from "./users.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof UserProfileError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error("User profile request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process profile request" });
}

export async function getMyProfileController(req: Request, res: Response) {
  try {
    const profile = await getMyProfile(req.user!.id);
    return res.json({ data: profile });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function updateMyProfileController(req: Request, res: Response) {
  try {
    const profile = await updateMyProfile(req.user!.id, req.body);
    return res.json({ data: profile });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getBuyerDashboardOverviewController(
  req: Request,
  res: Response,
) {
  try {
    const overview = await getBuyerDashboardOverview(req.user!.id);
    return res.json({ success: true, data: overview });
  } catch (error) {
    return handleError(res, error);
  }
}

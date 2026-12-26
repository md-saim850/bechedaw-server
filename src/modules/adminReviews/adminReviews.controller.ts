import type { Request, Response } from "express";
import {
  AdminReviewsError,
  getAdminReview,
  listAdminReviews,
  removeAdminReview,
} from "./adminReviews.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof AdminReviewsError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error("Admin reviews request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process admin reviews request" });
}

function readParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export async function listReviewsController(req: Request, res: Response) {
  try {
    const result = await listAdminReviews(req.query as Record<string, unknown>);
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getReviewDetailController(req: Request, res: Response) {
  try {
    const review = await getAdminReview(readParam(req.params.id));
    return res.json({ data: review });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function removeReviewController(req: Request, res: Response) {
  try {
    const result = await removeAdminReview(
      readParam(req.params.id),
      req.user!.id,
      req.body,
    );
    return res.json({ data: result });
  } catch (error) {
    return handleError(res, error);
  }
}

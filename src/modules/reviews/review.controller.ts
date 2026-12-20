import type { Request, Response } from "express";
import {
  createReview,
  getMyReviews,
  ReviewError,
} from "./review.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof ReviewError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error("Review request failed", error);
  return res.status(500).json({ message: "Unable to process review request" });
}

export async function listMyReviews(req: Request, res: Response) {
  try {
    const reviews = await getMyReviews(req.user!.id);
    return res.json({ data: reviews });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function addReview(req: Request, res: Response) {
  try {
    const body = (req.body ?? {}) as {
      orderId?: unknown;
      rating?: unknown;
      comment?: unknown;
    };
    const review = await createReview(req.user!.id, {
      orderId: typeof body.orderId === "string" ? body.orderId : "",
      rating: body.rating,
      comment: body.comment,
    });
    return res.status(201).json({ data: review });
  } catch (error) {
    return handleError(res, error);
  }
}

import type { Request, Response } from "express";
import {
  createReview,
  getEligibleReviewOrders,
  getMyReviews,
  getPublicTestimonials,
  getSellerReviews,
  ReviewError,
} from "./review.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof ReviewError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error("Review request failed", error);
  return res.status(500).json({ message: "Unable to process review request" });
}

function readParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function readQueryString(value: unknown): string {
  if (Array.isArray(value)) return readQueryString(value[0]);
  return typeof value === "string" ? value : "";
}

export async function listMyReviews(req: Request, res: Response) {
  try {
    const reviews = await getMyReviews(req.user!.id);
    return res.json({ data: reviews });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function listSellerReviews(req: Request, res: Response) {
  try {
    const result = await getSellerReviews(
      readParam(req.params.sellerId),
      req.query as Record<string, unknown>,
    );
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function listTestimonials(req: Request, res: Response) {
  try {
    const items = await getPublicTestimonials(req.query.limit);
    return res.json({ data: items });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function listEligibleReviewOrders(req: Request, res: Response) {
  try {
    const orders = await getEligibleReviewOrders(
      req.user!.id,
      readQueryString(req.query.sellerId),
    );
    return res.json({ data: orders });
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

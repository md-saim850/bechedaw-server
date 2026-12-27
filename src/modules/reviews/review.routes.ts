import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  addReview,
  listEligibleReviewOrders,
  listMyReviews,
  listSellerReviews,
  listTestimonials,
} from "./review.controller.js";

const router = Router();

router.get("/testimonials", listTestimonials);
router.get("/seller/:sellerId", listSellerReviews);

router.get(
  "/eligible-orders",
  verifyToken,
  allowRoles("user", "seller"),
  listEligibleReviewOrders,
);

router.get("/", verifyToken, allowRoles("user", "seller"), listMyReviews);

router.post("/", verifyToken, allowRoles("user", "seller"), addReview);

export default router;

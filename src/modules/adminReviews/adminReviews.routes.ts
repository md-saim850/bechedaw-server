import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  getReviewDetailController,
  listReviewsController,
  removeReviewController,
} from "./adminReviews.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("admin"), listReviewsController);

router.get("/:id", verifyToken, allowRoles("admin"), getReviewDetailController);

router.delete(
  "/:id",
  verifyToken,
  allowRoles("admin"),
  removeReviewController,
);

export default router;

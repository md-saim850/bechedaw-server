import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  featureListingController,
  getListingDetailController,
  listListingsController,
  removeListingController,
  reviewListingController,
} from "./adminListings.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("admin"), listListingsController);

router.patch(
  "/:id/review",
  verifyToken,
  allowRoles("admin"),
  reviewListingController,
);

router.patch(
  "/:id/feature",
  verifyToken,
  allowRoles("admin"),
  featureListingController,
);

router.delete(
  "/:id",
  verifyToken,
  allowRoles("admin"),
  removeListingController,
);

router.get(
  "/:id",
  verifyToken,
  allowRoles("admin"),
  getListingDetailController,
);

export default router;

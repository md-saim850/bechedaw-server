import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import {
  getBuyerDashboardOverviewController,
  getMyProfileController,
  updateMyProfileController,
} from "./users.controller.js";

const router = Router();

router.get("/me", verifyToken, getMyProfileController);

router.patch("/me", verifyToken, updateMyProfileController);

router.get(
  "/dashboard/overview",
  verifyToken,
  getBuyerDashboardOverviewController,
);

export default router;

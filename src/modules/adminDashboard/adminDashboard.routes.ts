import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  getDashboardStats,
  getRecentOrders,
  getRecentSellerApplications,
} from "./adminDashboard.controller.js";

const router = Router();

router.get(
  "/stats",
  verifyToken,
  allowRoles("admin"),
  getDashboardStats,
);

router.get(
  "/recent-orders",
  verifyToken,
  allowRoles("admin"),
  getRecentOrders,
);

router.get(
  "/recent-seller-applications",
  verifyToken,
  allowRoles("admin"),
  getRecentSellerApplications,
);

export default router;

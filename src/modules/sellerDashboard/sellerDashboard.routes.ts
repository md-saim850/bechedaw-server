import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  getDashboardStats,
  getRecentOrders,
} from "./sellerDashboard.controller.js";

const router = Router();

router.get(
  "/stats",
  verifyToken,
  allowRoles("seller"),
  getDashboardStats,
);

router.get(
  "/recent-orders",
  verifyToken,
  allowRoles("seller"),
  getRecentOrders,
);

export default router;

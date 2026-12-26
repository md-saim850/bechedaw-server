import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  confirmBuyerOrderDelivery,
  getBuyerOrderById,
  getBuyerOrders,
} from "./orders.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("user", "seller"), getBuyerOrders);

router.get(
  "/:id",
  verifyToken,
  allowRoles("user", "seller"),
  getBuyerOrderById,
);

router.patch(
  "/:id/delivered",
  verifyToken,
  allowRoles("user", "seller"),
  confirmBuyerOrderDelivery,
);

export default router;

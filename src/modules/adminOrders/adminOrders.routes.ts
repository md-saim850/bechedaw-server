import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  getOrderDetailController,
  listOrdersController,
  refundOrderController,
} from "./adminOrders.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("admin"), listOrdersController);

router.get("/:id", verifyToken, allowRoles("admin"), getOrderDetailController);

router.post(
  "/:id/refund",
  verifyToken,
  allowRoles("admin"),
  refundOrderController,
);

export default router;

import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  getSellerSaleById,
  getSellerSales,
  updateSellerSaleStatus,
} from "./sellerSales.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("seller"), getSellerSales);

router.get("/:id", verifyToken, allowRoles("seller"), getSellerSaleById);

router.patch(
  "/:id/status",
  verifyToken,
  allowRoles("seller"),
  updateSellerSaleStatus,
);

export default router;

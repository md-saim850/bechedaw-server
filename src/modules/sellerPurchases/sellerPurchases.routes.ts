import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  getSellerPurchaseById,
  getSellerPurchases,
} from "./sellerPurchases.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("seller"), getSellerPurchases);

router.get("/:id", verifyToken, allowRoles("seller"), getSellerPurchaseById);

export default router;

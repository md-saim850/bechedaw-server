import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  getSellerProfileController,
  updateSellerProfileController,
} from "./sellerProfile.controller.js";

const router = Router();

router.get(
  "/",
  verifyToken,
  allowRoles("seller"),
  getSellerProfileController,
);

router.patch(
  "/",
  verifyToken,
  allowRoles("seller"),
  updateSellerProfileController,
);

export default router;

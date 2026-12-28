import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  approveSellerController,
  getSellerDetailController,
  getSellerDocumentController,
  getSellerListingsController,
  getSellerSalesController,
  listSellersController,
  reviewSellerController,
  updateSellerBanController,
  updateSellerSuspensionController,
} from "./adminSellers.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("admin"), listSellersController);

router.get(
  "/:id/document",
  verifyToken,
  allowRoles("admin"),
  getSellerDocumentController,
);

router.get(
  "/:id/listings",
  verifyToken,
  allowRoles("admin"),
  getSellerListingsController,
);

router.get(
  "/:id/sales",
  verifyToken,
  allowRoles("admin"),
  getSellerSalesController,
);

router.patch(
  "/:id/approve",
  verifyToken,
  allowRoles("admin"),
  approveSellerController,
);

router.patch(
  "/:id/review",
  verifyToken,
  allowRoles("admin"),
  reviewSellerController,
);

router.patch(
  "/:id/suspension",
  verifyToken,
  allowRoles("admin"),
  updateSellerSuspensionController,
);

router.patch(
  "/:id/ban",
  verifyToken,
  allowRoles("admin"),
  updateSellerBanController,
);

router.get("/:id", verifyToken, allowRoles("admin"), getSellerDetailController);

export default router;

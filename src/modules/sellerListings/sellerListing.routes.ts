import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  createSellerListing,
  getSellerListingById,
  listSellerListingCategories,
  listSellerListings,
  removeSellerListing,
  updateSellerListing,
} from "./sellerListing.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("seller"), listSellerListings);

router.post("/", verifyToken, allowRoles("seller"), createSellerListing);

router.get(
  "/categories",
  verifyToken,
  allowRoles("seller"),
  listSellerListingCategories,
);

router.get("/:id", verifyToken, allowRoles("seller"), getSellerListingById);

router.patch("/:id", verifyToken, allowRoles("seller"), updateSellerListing);

router.delete("/:id", verifyToken, allowRoles("seller"), removeSellerListing);

export default router;

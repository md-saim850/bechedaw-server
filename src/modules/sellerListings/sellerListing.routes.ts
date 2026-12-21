import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  getSellerListingById,
  listSellerListings,
  removeSellerListing,
} from "./sellerListing.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("seller"), listSellerListings);

router.get("/:id", verifyToken, allowRoles("seller"), getSellerListingById);

router.delete("/:id", verifyToken, allowRoles("seller"), removeSellerListing);

export default router;

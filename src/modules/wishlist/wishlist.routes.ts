import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  addWishlistItem,
  listWishlist,
  removeWishlistItem,
} from "./wishlist.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("user", "seller"), listWishlist);

router.post(
  "/:listingId",
  verifyToken,
  allowRoles("user", "seller"),
  addWishlistItem,
);

router.delete(
  "/:listingId",
  verifyToken,
  allowRoles("user", "seller"),
  removeWishlistItem,
);

export default router;

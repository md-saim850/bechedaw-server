import { Router } from "express";
import {
  getFeaturedListings,
  getListing,
  getListings,
  getPublicCategories,
} from "./listing.controller.js";

const router = Router();

router.get("/", getListings);
router.get("/featured", getFeaturedListings);
router.get("/categories", getPublicCategories);
router.get("/:id", getListing);

export default router;

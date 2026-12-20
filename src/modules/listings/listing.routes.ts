import { Router } from "express";
import { getListing, getListings } from "./listing.controller.js";

const router = Router();

router.get("/", getListings);
router.get("/:id", getListing)

export default router;

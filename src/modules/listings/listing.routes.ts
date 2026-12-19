import { Router } from "express";
import { getListings } from "./listing.controller.js";

const router = Router();

router.get("/", getListings);
router.get("/:id", getListings)

export default router;

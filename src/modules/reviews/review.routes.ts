import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import { addReview, listMyReviews } from "./review.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("user", "seller"), listMyReviews);

router.post("/", verifyToken, allowRoles("user", "seller"), addReview);

export default router;

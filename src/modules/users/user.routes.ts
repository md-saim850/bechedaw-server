import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
const router = Router();
router.get("/me", verifyToken, (req, res) => res.json({ data: req.user }));
export default router;

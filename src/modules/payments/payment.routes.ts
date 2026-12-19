import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import { checkout } from "./payment.controller.js";
const router = Router();
router.post(
  "/checkout-session",
  verifyToken,
  allowRoles("user", "seller"),
  checkout,
);
export default router;

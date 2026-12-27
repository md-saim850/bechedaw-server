import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import { getSellerPaymentsController } from "./sellerPayments.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("seller"), getSellerPaymentsController);

export default router;

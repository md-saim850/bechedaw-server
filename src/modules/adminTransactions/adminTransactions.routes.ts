import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  getTransactionDetailController,
  listTransactionsController,
} from "./adminTransactions.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("admin"), listTransactionsController);

router.get(
  "/:id",
  verifyToken,
  allowRoles("admin"),
  getTransactionDetailController,
);

export default router;

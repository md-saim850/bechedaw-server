import express, { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  createCheckoutSessionController,
  createOrderCheckoutSessionController,
  getBuyerPaymentDetailController,
  getBuyerPaymentHistoryController,
  getCheckoutOrderController,
  getPaymentStatusByOrderController,
  getPaymentStatusController,
  stripeWebhookController,
} from "./payment.controller.js";

const router = Router();

router.post(
  "/create-checkout-session",
  verifyToken,
  allowRoles("user", "seller"),
  createOrderCheckoutSessionController,
);

router.post(
  "/checkout-session",
  verifyToken,
  allowRoles("user", "seller"),
  createCheckoutSessionController,
);

router.get(
  "/status",
  verifyToken,
  allowRoles("user", "seller"),
  getPaymentStatusController,
);

router.get(
  "/history",
  verifyToken,
  allowRoles("user", "seller"),
  getBuyerPaymentHistoryController,
);

router.get(
  "/history/:paymentId",
  verifyToken,
  allowRoles("user", "seller"),
  getBuyerPaymentDetailController,
);

router.get(
  "/checkout/:orderId",
  verifyToken,
  allowRoles("user", "seller"),
  getCheckoutOrderController,
);

router.get(
  "/status/:orderId",
  verifyToken,
  allowRoles("user", "seller"),
  getPaymentStatusByOrderController,
);

/**
 * Mounted before express.json() so Stripe signature verification receives
 * the untouched raw request body as a Buffer.
 */
export const paymentWebhookRouter = Router();

paymentWebhookRouter.post(
  "/",
  express.raw({ type: "application/json" }),
  stripeWebhookController,
);

export default router;

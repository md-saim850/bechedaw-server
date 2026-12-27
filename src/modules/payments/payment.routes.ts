import express, { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  createCheckoutSessionController,
  createListingOrderController,
  createOrderCheckoutSessionController,
  getBuyerPaymentDetailController,
  getBuyerPaymentHistoryController,
  getCheckoutOrderController,
  getMyPaymentsController,
  getOrderPaymentsController,
  getPaymentByTransactionController,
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

router.post(
  "/checkout/orders",
  verifyToken,
  allowRoles("user", "seller"),
  createListingOrderController,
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

router.get(
  "/my-payments",
  verifyToken,
  allowRoles("user", "seller", "admin"),
  getMyPaymentsController,
);

router.get(
  "/order/:orderId",
  verifyToken,
  allowRoles("user", "seller", "admin"),
  getOrderPaymentsController,
);

router.get(
  "/:transactionId",
  verifyToken,
  allowRoles("user", "seller", "admin"),
  getPaymentByTransactionController,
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

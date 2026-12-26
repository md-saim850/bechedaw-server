import express, { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  createCheckoutSessionController,
  stripeWebhookController,
} from "./payment.controller.js";

const router = Router();

router.post(
  "/checkout-session",
  verifyToken,
  allowRoles("user", "seller"),
  createCheckoutSessionController,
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

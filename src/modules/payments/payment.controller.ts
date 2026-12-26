import type { Request, Response } from "express";
import type Stripe from "stripe";
import { env } from "../../config/env.js";
import { stripe } from "../../config/stripe.js";
import {
  createCheckoutSession,
  PaymentError,
  processStripeWebhookEvent,
} from "./payment.service.js";
import { createCheckoutSessionSchema } from "./payment.validation.js";

function handlePaymentError(res: Response, error: unknown) {
  if (error instanceof PaymentError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error("Payment request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process payment request" });
}

export async function createCheckoutSessionController(
  req: Request,
  res: Response,
) {
  try {
    const parsed = createCheckoutSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const message =
        issue?.code === "unrecognized_keys"
          ? "Only orderId, listingId and shippingAddress can be provided."
          : issue?.message || "Invalid checkout request";
      return res.status(400).json({ message });
    }

    const result = await createCheckoutSession(parsed.data, {
      id: req.user!.id,
      email: req.user!.email,
    });
    return res.status(201).json({ data: result });
  } catch (error) {
    return handlePaymentError(res, error);
  }
}

export async function stripeWebhookController(req: Request, res: Response) {
  const signatureHeader = req.headers["stripe-signature"];
  const signature = Array.isArray(signatureHeader)
    ? signatureHeader[0]
    : signatureHeader;

  if (!signature) {
    return res.status(400).json({ message: "Missing Stripe signature" });
  }

  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({ message: "Invalid webhook payload" });
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      signature,
      env.STRIPE_WEBHOOK_SECRET,
    );
  } catch (error) {
    console.error("Stripe webhook signature verification failed", error);
    return res
      .status(400)
      .json({ message: "Invalid Stripe webhook signature" });
  }

  try {
    const result = await processStripeWebhookEvent(event);
    return res.json(result);
  } catch (error) {
    if (error instanceof PaymentError) {
      console.error("Stripe webhook rejected", error.message);
      return res.status(400).json({ message: error.message });
    }

    console.error("Stripe webhook processing failed", error);
    return res.status(500).json({ message: "Webhook processing failed" });
  }
}

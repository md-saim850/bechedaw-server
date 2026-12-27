import type { Request, Response } from "express";
import type Stripe from "stripe";
import { env } from "../../config/env.js";
import { stripe } from "../../config/stripe.js";
import {
  createCheckoutSession,
  createListingOrder,
  createOrderCheckoutSession,
  getBuyerPaymentDetail,
  getBuyerPaymentHistory,
  getCheckoutOrderForUser,
  getMyPayments,
  getOrderPaymentsForUser,
  getPaymentByTransactionIdForUser,
  getPaymentStatusForUser,
  PaymentError,
  processStripeWebhookEvent,
} from "./payment.service.js";
import {
  buyerPaymentHistoryQuerySchema,
  checkoutOrderParamsSchema,
  createCheckoutSessionSchema,
  createListingOrderSchema,
  createOrderCheckoutSessionSchema,
  myPaymentsQuerySchema,
  paymentIdParamsSchema,
  paymentStatusQuerySchema,
  transactionIdParamsSchema,
} from "./payment.validation.js";

function handlePaymentError(res: Response, error: unknown) {
  if (error instanceof PaymentError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error("Payment request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process payment request" });
}

function readQueryString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0];
  }
  return undefined;
}

export async function getBuyerPaymentHistoryController(
  req: Request,
  res: Response,
) {
  try {
    const parsed = buyerPaymentHistoryQuerySchema.safeParse({
      search:
        readQueryString(req.query.search) ?? readQueryString(req.query.q),
      status: readQueryString(req.query.status),
      page: readQueryString(req.query.page),
      limit: readQueryString(req.query.limit),
      sort: readQueryString(req.query.sort),
    });
    if (!parsed.success) {
      return res.status(400).json({
        message:
          parsed.error.issues[0]?.message || "Invalid payment history query",
      });
    }

    const result = await getBuyerPaymentHistory(parsed.data, {
      id: req.user!.id,
      email: req.user!.email,
      role: req.user!.role,
    });

    return res.json({
      data: result.items,
      meta: {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
      },
    });
  } catch (error) {
    return handlePaymentError(res, error);
  }
}

export async function getBuyerPaymentDetailController(
  req: Request,
  res: Response,
) {
  try {
    const parsed = paymentIdParamsSchema.safeParse({
      paymentId: readQueryString(req.params.paymentId) ?? "",
    });
    if (!parsed.success) {
      return res.status(400).json({
        message: parsed.error.issues[0]?.message || "Invalid payment id",
      });
    }

    const result = await getBuyerPaymentDetail(parsed.data.paymentId, {
      id: req.user!.id,
      email: req.user!.email,
      role: req.user!.role,
    });
    return res.json({ data: result });
  } catch (error) {
    return handlePaymentError(res, error);
  }
}

export async function getCheckoutOrderController(
  req: Request,
  res: Response,
) {
  try {
    const parsed = checkoutOrderParamsSchema.safeParse({
      orderId: readQueryString(req.params.orderId) ?? "",
    });
    if (!parsed.success) {
      return res.status(400).json({
        message:
          parsed.error.issues[0]?.message || "Invalid checkout order request",
      });
    }

    const result = await getCheckoutOrderForUser(parsed.data.orderId, {
      id: req.user!.id,
      email: req.user!.email,
      role: req.user!.role,
    });
    return res.json({ data: result });
  } catch (error) {
    return handlePaymentError(res, error);
  }
}

export async function createListingOrderController(
  req: Request,
  res: Response,
) {
  try {
    const parsed = createListingOrderSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const message =
        issue?.code === "unrecognized_keys"
          ? "Only listingId can be provided."
          : issue?.message || "Invalid order request";
      return res.status(400).json({ message });
    }

    const result = await createListingOrder(parsed.data, {
      id: req.user!.id,
      email: req.user!.email,
      role: req.user!.role,
    });
    return res.status(201).json({ data: result });
  } catch (error) {
    return handlePaymentError(res, error);
  }
}

export async function createOrderCheckoutSessionController(
  req: Request,
  res: Response,
) {
  try {
    const parsed = createOrderCheckoutSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const message =
        issue?.code === "unrecognized_keys"
          ? "Only orderId and shippingAddress can be provided."
          : issue?.message || "Invalid checkout request";
      return res.status(400).json({ message });
    }

    const result = await createOrderCheckoutSession(parsed.data, {
      id: req.user!.id,
      email: req.user!.email,
      role: req.user!.role,
    });
    return res.status(201).json({ data: result });
  } catch (error) {
    return handlePaymentError(res, error);
  }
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
      role: req.user!.role,
    });
    return res.status(201).json({ data: result });
  } catch (error) {
    return handlePaymentError(res, error);
  }
}

export async function getPaymentStatusController(
  req: Request,
  res: Response,
) {
  try {
    const parsed = paymentStatusQuerySchema.safeParse({
      orderId: readQueryString(req.query.orderId) ?? readQueryString(req.query.order_id),
      sessionId:
        readQueryString(req.query.sessionId) ??
        readQueryString(req.query.session_id),
    });
    if (!parsed.success) {
      return res.status(400).json({
        message:
          parsed.error.issues[0]?.message ||
          "Invalid payment status request",
      });
    }

    const result = await getPaymentStatusForUser(parsed.data, {
      id: req.user!.id,
      email: req.user!.email,
      role: req.user!.role,
    });
    return res.json({ data: result });
  } catch (error) {
    return handlePaymentError(res, error);
  }
}

export async function getPaymentStatusByOrderController(
  req: Request,
  res: Response,
) {
  try {
    const parsed = paymentStatusQuerySchema.safeParse({
      orderId: readQueryString(req.params.orderId),
      sessionId:
        readQueryString(req.query.sessionId) ??
        readQueryString(req.query.session_id),
    });
    if (!parsed.success) {
      return res.status(400).json({
        message:
          parsed.error.issues[0]?.message ||
          "Invalid payment status request",
      });
    }

    const result = await getPaymentStatusForUser(parsed.data, {
      id: req.user!.id,
      email: req.user!.email,
      role: req.user!.role,
    });
    return res.json({ data: result });
  } catch (error) {
    return handlePaymentError(res, error);
  }
}

export async function getMyPaymentsController(req: Request, res: Response) {
  try {
    const parsed = myPaymentsQuerySchema.safeParse({
      status: readQueryString(req.query.status),
      page: readQueryString(req.query.page),
      limit: readQueryString(req.query.limit),
      sort: readQueryString(req.query.sort),
    });
    if (!parsed.success) {
      return res.status(400).json({
        message:
          parsed.error.issues[0]?.message || "Invalid payments query",
      });
    }

    const result = await getMyPayments(parsed.data, {
      id: req.user!.id,
      email: req.user!.email,
      role: req.user!.role,
    });
    return res.json({
      data: result.items,
      meta: {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
      },
    });
  } catch (error) {
    return handlePaymentError(res, error);
  }
}

export async function getOrderPaymentsController(req: Request, res: Response) {
  try {
    const parsed = checkoutOrderParamsSchema.safeParse({
      orderId: readQueryString(req.params.orderId) ?? "",
    });
    if (!parsed.success) {
      return res.status(400).json({
        message:
          parsed.error.issues[0]?.message || "Invalid order payment request",
      });
    }

    const result = await getOrderPaymentsForUser(parsed.data.orderId, {
      id: req.user!.id,
      email: req.user!.email,
      role: req.user!.role,
    });
    return res.json({
      data: result.items,
      meta: {
        orderId: result.orderId,
        orderNumber: result.orderNumber,
        total: result.total,
      },
    });
  } catch (error) {
    return handlePaymentError(res, error);
  }
}

export async function getPaymentByTransactionController(
  req: Request,
  res: Response,
) {
  try {
    const parsed = transactionIdParamsSchema.safeParse({
      transactionId: readQueryString(req.params.transactionId) ?? "",
    });
    if (!parsed.success) {
      return res.status(400).json({
        message:
          parsed.error.issues[0]?.message || "Invalid payment request",
      });
    }

    const result = await getPaymentByTransactionIdForUser(
      parsed.data.transactionId,
      {
        id: req.user!.id,
        email: req.user!.email,
        role: req.user!.role,
      },
    );
    return res.json({ data: result });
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

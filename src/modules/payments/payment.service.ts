import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import type Stripe from "stripe";
import { env } from "../../config/env.js";
import { stripe } from "../../config/stripe.js";
import {
  ensurePaymentIndexes,
  paymentRepository,
} from "./payment.repository.js";
import type {
  CheckoutSessionResult,
  CreateCheckoutInput,
  PaymentDocument,
  PaymentListingDocument,
  PaymentOrderDocument,
  PaymentWebhookResult,
} from "./payment.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const CHECKOUT_LOCK_MS = 60_000;

export class PaymentError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "PaymentError";
    this.status = status;
  }
}

interface AuthenticatedUser {
  id: string;
  email: string;
}

interface OrderFinancials {
  amount: number;
  amountInCents: number;
  currency: string;
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeId(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value);
}

function parseObjectId(value: string, fieldName: string): ObjectId {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new PaymentError(400, `Invalid ${fieldName}`);
  }
  return new ObjectId(value);
}

function toObjectIdOrNull(value: unknown): ObjectId | null {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && OBJECT_ID_PATTERN.test(value)) {
    return new ObjectId(value);
  }
  return null;
}

function toLookupId(value: unknown): ObjectId | string | null {
  if (value === undefined || value === null) return null;
  if (value instanceof ObjectId) return value;
  return String(value);
}

function getOrderFinancials(order: PaymentOrderDocument): OrderFinancials {
  const rawAmount = Number(order.amount);
  if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
    throw new PaymentError(400, "Order amount is invalid");
  }
  const amountInCents = Math.round(rawAmount * 100);
  if (amountInCents <= 0) {
    throw new PaymentError(400, "Order amount is invalid");
  }
  const currency = normalizeText(order.currency).toLowerCase() || "bdt";
  if (!/^[a-z]{3}$/.test(currency)) {
    throw new PaymentError(400, "Order currency is invalid");
  }
  return { amount: rawAmount, amountInCents, currency };
}

function getListingPrice(listing: PaymentListingDocument): number {
  const amount = Number(listing.price);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new PaymentError(400, "Listing price is invalid");
  }
  return amount;
}

function getEffectiveOrderStatus(order: PaymentOrderDocument): string {
  return (
    normalizeText(order.status).toLowerCase() ||
    normalizeText(order.orderStatus).toLowerCase() ||
    "pending"
  );
}

function getEffectivePaymentStatus(order: PaymentOrderDocument): string {
  return normalizeText(order.paymentStatus).toLowerCase() || "unpaid";
}

function validateOrderPayable(order: PaymentOrderDocument) {
  const status = normalizeText(order.status).toLowerCase();
  const orderStatus = normalizeText(order.orderStatus).toLowerCase();
  const paymentStatus = getEffectivePaymentStatus(order);

  if (status === "cancelled" || orderStatus === "cancelled") {
    throw new PaymentError(409, "Cancelled orders cannot be paid");
  }
  if (paymentStatus === "paid") {
    throw new PaymentError(409, "This order has already been paid");
  }
  if (paymentStatus === "refunded") {
    throw new PaymentError(409, "This order has already been refunded");
  }
  if (!order.buyerId || !order.sellerId || !order.listingId) {
    throw new PaymentError(400, "This order is invalid and cannot be paid");
  }
  getOrderFinancials(order);
}

function isStripeResourceMissing(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      ("code" in error
        ? (error as { code?: unknown }).code === "resource_missing"
        : false),
  );
}

function getStripeId(
  value: string | { id: string } | null | undefined,
): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  return typeof value.id === "string" ? value.id : null;
}

function getProductDetails(order: PaymentOrderDocument): {
  name: string;
  description: string;
} {
  const snapshot = order.listingSnapshot;
  const name =
    normalizeText(snapshot?.title) || "Bechedaw marketplace order";
  const descriptionParts = [
    normalizeText(snapshot?.condition),
    normalizeText(snapshot?.location),
  ].filter(Boolean);
  const description =
    descriptionParts.length > 0
      ? descriptionParts.join(" · ").slice(0, 500)
      : "Second-hand marketplace purchase on Bechedaw";

  return { name: name.slice(0, 250), description };
}

function buildSessionParams(
  order: PaymentOrderDocument,
  user: AuthenticatedUser,
  session: {
    orderId: ObjectId;
    amount: OrderFinancials;
    product: { name: string; description: string };
  },
): Stripe.Checkout.SessionCreateParams {
  const metadata = {
    orderId: session.orderId.toHexString(),
    buyerId: user.id,
    listingId: normalizeId(order.listingId),
  };

  const params: Stripe.Checkout.SessionCreateParams = {
    mode: "payment",
    client_reference_id: session.orderId.toHexString(),
    metadata,
    payment_intent_data: { metadata },
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: session.amount.currency,
          unit_amount: session.amount.amountInCents,
          product_data: {
            name: session.product.name,
            description: session.product.description,
          },
        },
      },
    ],
    success_url: `${env.CLIENT_URL}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.CLIENT_URL}/checkout/cancel?order_id=${session.orderId.toHexString()}`,
  };

  if (user.email) {
    params.customer_email = user.email;
  }

  return params;
}

function sessionMatchesOrder(
  session: Stripe.Checkout.Session,
  order: PaymentOrderDocument,
  financials: OrderFinancials,
): boolean {
  const metadataOrderId = normalizeText(session.metadata?.orderId);
  const referenceOrderId = normalizeText(session.client_reference_id);
  if (metadataOrderId && metadataOrderId !== normalizeId(order._id)) {
    return false;
  }
  if (referenceOrderId && referenceOrderId !== normalizeId(order._id)) {
    return false;
  }
  const metadataBuyerId = normalizeText(session.metadata?.buyerId);
  if (metadataBuyerId && metadataBuyerId !== normalizeId(order.buyerId)) {
    return false;
  }
  if (
    typeof session.amount_total === "number" &&
    session.amount_total !== financials.amountInCents
  ) {
    return false;
  }
  if (
    session.currency &&
    session.currency.toLowerCase() !== financials.currency
  ) {
    return false;
  }
  return true;
}

async function createPendingPayment(
  order: PaymentOrderDocument,
  user: AuthenticatedUser,
  session: Stripe.Checkout.Session,
  financials: OrderFinancials,
  now: Date,
): Promise<void> {
  const document: PaymentDocument = {
    orderId: order._id,
    buyerId: user.id,
    sellerId: normalizeId(order.sellerId),
    listingId: toLookupId(order.listingId),
    stripeSessionId: session.id,
    stripePaymentIntentId: null,
    checkoutUrl: session.url ?? null,
    transactionId: `pending_${randomUUID()}`,
    amount: financials.amount,
    currency: financials.currency,
    method: "stripe",
    status: "pending",
    failureReason: null,
    paidAt: null,
    failedAt: null,
    gatewayResponse: null,
    createdAt: now,
    updatedAt: now,
  };

  await paymentRepository.createPendingPayment(document);
}

async function ensurePendingPaymentForSession(
  order: PaymentOrderDocument,
  user: AuthenticatedUser,
  session: Stripe.Checkout.Session,
  financials: OrderFinancials,
): Promise<void> {
  const existing = await paymentRepository.findPaymentBySessionId(session.id);
  if (existing) return;
  await createPendingPayment(order, user, session, financials, new Date());
}

async function createCheckoutForOrder(
  order: PaymentOrderDocument,
  user: AuthenticatedUser,
): Promise<CheckoutSessionResult> {
  const orderId = order._id;
  const lockNow = new Date();
  const lockUntil = new Date(lockNow.getTime() + CHECKOUT_LOCK_MS);
  const locked = await paymentRepository.acquireCheckoutLock(
    orderId,
    user.id,
    lockUntil,
    lockNow,
  );

  if (!locked) {
    const latest = await paymentRepository.findOrderById(orderId);
    if (!latest) throw new PaymentError(404, "Order not found");
    if (normalizeId(latest.buyerId) !== user.id) {
      throw new PaymentError(403, "You can only pay for your own orders");
    }
    validateOrderPayable(latest);
    throw new PaymentError(
      409,
      "A checkout is already being prepared for this order. Please try again.",
    );
  }

  validateOrderPayable(locked);
  const financials = getOrderFinancials(locked);
  let createdSessionId: string | null = null;

  try {
    if (locked.stripeSessionId) {
      let existing: Stripe.Checkout.Session | null = null;
      try {
        existing = await stripe.checkout.sessions.retrieve(
          locked.stripeSessionId,
        );
      } catch (error) {
        if (!isStripeResourceMissing(error)) {
          throw new PaymentError(
            502,
            "Unable to verify the existing checkout session",
          );
        }
      }

      if (existing) {
        if (!sessionMatchesOrder(existing, locked, financials)) {
          if (existing.status === "open") {
            try {
              await stripe.checkout.sessions.expire(existing.id);
            } catch {
              // The session may have expired or completed already.
            }
          }
          await paymentRepository.markPaymentFailedBySession(
            existing.id,
            "Checkout session no longer matches this order",
            new Date(),
          );
        } else if (existing.status === "open") {
          const now = new Date();
          const attached = await paymentRepository.attachCheckoutSession(
            orderId,
            existing.id,
            now,
          );
          if (!attached) {
            throw new PaymentError(409, "This order can no longer be paid");
          }
          if (!existing.url) {
            throw new PaymentError(
              502,
              "Existing checkout session has no checkout URL",
            );
          }
          await ensurePendingPaymentForSession(
            locked,
            user,
            existing,
            financials,
          );
          return {
            url: existing.url,
            orderId: orderId.toHexString(),
            sessionId: existing.id,
            amount: financials.amount,
            currency: financials.currency,
            reused: true,
          };
        } else if (existing.status === "complete") {
          await paymentRepository.releaseCheckoutLock(orderId);
          throw new PaymentError(
            409,
            existing.payment_status === "paid"
              ? "Payment has already been submitted and is awaiting confirmation."
              : "Payment is currently processing.",
          );
        } else if (existing.status === "expired") {
          await paymentRepository.markPaymentFailedBySession(
            existing.id,
            "Checkout session expired",
            new Date(),
          );
        }
      }
    }

    const product = getProductDetails(locked);
    const attempt = Math.max(1, Math.trunc(Number(locked.paymentAttempt) || 1));
    let session: Stripe.Checkout.Session;
    try {
      session = await stripe.checkout.sessions.create(
        buildSessionParams(locked, user, {
          orderId,
          amount: financials,
          product,
        }),
        {
          idempotencyKey: `bechedaw-checkout-${orderId.toHexString()}-${attempt}`,
        },
      );
    } catch (error) {
      console.error(
        "Stripe checkout session creation failed:",
        error instanceof Error ? error.message : error,
      );
      throw new PaymentError(
        502,
        "Unable to create Stripe checkout session",
      );
    }

    createdSessionId = session.id;
    if (!session.url) {
      throw new PaymentError(502, "Stripe did not return a checkout URL");
    }

    const now = new Date();
    const attached = await paymentRepository.attachCheckoutSession(
      orderId,
      session.id,
      now,
    );
    if (!attached) {
      throw new PaymentError(409, "This order can no longer be paid");
    }

    const existingPayment = await paymentRepository.findPaymentBySessionId(
      session.id,
    );
    if (!existingPayment) {
      await createPendingPayment(locked, user, session, financials, now);
    }

    return {
      url: session.url,
      orderId: orderId.toHexString(),
      sessionId: session.id,
      amount: financials.amount,
      currency: financials.currency,
      reused: false,
    };
  } catch (error) {
    if (createdSessionId) {
      await paymentRepository
        .markPaymentFailedBySession(
          createdSessionId,
          error instanceof Error ? error.message : "Checkout creation failed",
          new Date(),
        )
        .catch(() => undefined);
    }
    await paymentRepository.releaseCheckoutLock(orderId).catch(() => undefined);
    throw error;
  }
}

async function createCheckoutForListing(
  input: CreateCheckoutInput,
  user: AuthenticatedUser,
): Promise<CheckoutSessionResult> {
  if (!input.listingId) {
    throw new PaymentError(400, "listingId is required");
  }
  if (!input.shippingAddress) {
    throw new PaymentError(400, "Shipping address is required");
  }

  const listingId = parseObjectId(input.listingId, "listing id");
  const listing = await paymentRepository.findListingById(listingId);
  if (!listing) {
    throw new PaymentError(404, "Listing not found");
  }
  if (normalizeId(listing.sellerId) === user.id) {
    throw new PaymentError(400, "You cannot buy your own listing");
  }
  if (
    listing.isDeleted ||
    !["approved", "active"].includes(
      normalizeText(listing.status).toLowerCase(),
    )
  ) {
    throw new PaymentError(409, "Listing is no longer available");
  }
  if (!listing.sellerId) {
    throw new PaymentError(400, "Listing seller information is invalid");
  }

  const amount = getListingPrice(listing);
  const now = new Date();
  const reserved = await paymentRepository.reserveListing(
    listingId,
    user.id,
    now,
  );
  if (!reserved) {
    throw new PaymentError(409, "Listing is no longer available");
  }

  let orderId: ObjectId | null = null;
  let createdSessionId: string | null = null;

  try {
    const images = Array.isArray(listing.images)
      ? listing.images.filter(
          (image): image is string =>
            typeof image === "string" && image.trim().length > 0,
        )
      : [];

    orderId = await paymentRepository.createOrder({
      buyerId: user.id,
      sellerId: normalizeId(listing.sellerId),
      listingId: listing._id,
      amount,
      quantity: 1,
      currency: "bdt",
      status: "pending",
      paymentStatus: "unpaid",
      shippingAddress: input.shippingAddress.trim(),
      listingSnapshot: {
        title: normalizeText(listing.title),
        image: images[0] ?? null,
        price: amount,
        categoryId: normalizeText(listing.categoryId),
        condition: normalizeText(listing.condition),
        location: normalizeText(listing.location),
      },
      createdAt: now,
      updatedAt: now,
    });

    const order = await paymentRepository.findOrderById(orderId);
    if (!order) {
      throw new PaymentError(500, "Unable to create order for checkout");
    }

    const financials = getOrderFinancials(order);
    const product = getProductDetails(order);
    let session: Stripe.Checkout.Session;
    try {
      session = await stripe.checkout.sessions.create(
        buildSessionParams(order, user, {
          orderId,
          amount: financials,
          product,
        }),
        {
          idempotencyKey: `bechedaw-checkout-${orderId.toHexString()}-1`,
        },
      );
    } catch (error) {
      console.error(
        "Stripe checkout session creation failed:",
        error instanceof Error ? error.message : error,
      );
      throw new PaymentError(
        502,
        "Unable to create Stripe checkout session",
      );
    }

    createdSessionId = session.id;
    if (!session.url) {
      throw new PaymentError(502, "Stripe did not return a checkout URL");
    }

    const attachedAt = new Date();
    const attached = await paymentRepository.attachCheckoutSession(
      orderId,
      session.id,
      attachedAt,
    );
    if (!attached) {
      throw new PaymentError(409, "This order can no longer be paid");
    }

    const existingPayment = await paymentRepository.findPaymentBySessionId(
      session.id,
    );
    if (!existingPayment) {
      await createPendingPayment(order, user, session, financials, attachedAt);
    }

    return {
      url: session.url,
      orderId: orderId.toHexString(),
      sessionId: session.id,
      amount: financials.amount,
      currency: financials.currency,
      reused: false,
    };
  } catch (error) {
    if (createdSessionId) {
      await paymentRepository
        .markPaymentFailedBySession(
          createdSessionId,
          error instanceof Error ? error.message : "Checkout creation failed",
          new Date(),
        )
        .catch(() => undefined);
      try {
        await stripe.checkout.sessions.expire(createdSessionId);
      } catch {
        // Session may already be expired or completed.
      }
    }
    if (orderId) {
      await paymentRepository
        .markNewOrderFailed(orderId, new Date())
        .catch(() => undefined);
    }
    await paymentRepository
      .releaseListingReservation(listingId, user.id, new Date())
      .catch(() => undefined);
    throw error;
  }
}

export async function createCheckoutSession(
  input: CreateCheckoutInput,
  user: AuthenticatedUser,
): Promise<CheckoutSessionResult> {
  await ensurePaymentIndexes();

  if (input.listingId) {
    return createCheckoutForListing(input, user);
  }

  if (!input.orderId) {
    throw new PaymentError(400, "orderId or listingId is required");
  }

  const orderId = parseObjectId(input.orderId, "order id");
  const order = await paymentRepository.findOrderById(orderId);
  if (!order) {
    throw new PaymentError(404, "Order not found");
  }
  if (normalizeId(order.buyerId) !== user.id) {
    throw new PaymentError(403, "You can only pay for your own orders");
  }
  validateOrderPayable(order);

  if (input.shippingAddress && input.shippingAddress.trim()) {
    await paymentRepository.updateOrderShippingAddress(
      orderId,
      input.shippingAddress.trim(),
      new Date(),
    );
  }

  return createCheckoutForOrder(order, user);
}

function extractSessionOrderId(session: Stripe.Checkout.Session): ObjectId {
  const metadataOrderId = normalizeText(session.metadata?.orderId);
  const referenceOrderId = normalizeText(session.client_reference_id);
  const rawOrderId = metadataOrderId || referenceOrderId;

  if (!rawOrderId) {
    throw new PaymentError(
      400,
      "Checkout session is missing order metadata",
    );
  }
  if (
    metadataOrderId &&
    referenceOrderId &&
    metadataOrderId !== referenceOrderId
  ) {
    throw new PaymentError(
      400,
      "Checkout session order reference mismatch",
    );
  }
  return parseObjectId(rawOrderId, "order id");
}

async function syncPaidPayment(
  order: PaymentOrderDocument,
  session: Stripe.Checkout.Session,
  paymentIntentId: string | null,
  transactionId: string,
  financials: OrderFinancials,
  now: Date,
) {
  const metadataBuyerId = normalizeText(session.metadata?.buyerId);
  if (
    metadataBuyerId &&
    normalizeId(order.buyerId) !== metadataBuyerId
  ) {
    throw new PaymentError(
      400,
      "Checkout session buyer does not match order buyer",
    );
  }

  await paymentRepository.markPaymentPaid({
    orderId: order._id,
    buyerId: normalizeId(order.buyerId),
    sellerId: normalizeId(order.sellerId),
    listingId: toLookupId(order.listingId),
    sessionId: session.id,
    paymentIntentId,
    transactionId,
    amount: financials.amount,
    currency: financials.currency,
    now,
    gatewayResponse: {
      checkoutSessionId: session.id,
      paymentIntentId,
      paymentStatus: session.payment_status ?? null,
      amountTotal: session.amount_total ?? null,
      currency: session.currency ?? null,
    },
  });
}

async function markListingSoldIfNeeded(
  order: PaymentOrderDocument,
  now: Date,
) {
  const listingId = toObjectIdOrNull(order.listingId);
  if (!listingId) return;
  await paymentRepository.markListingSold(listingId, now);
}

async function handleCheckoutPaid(
  session: Stripe.Checkout.Session,
): Promise<boolean> {
  if (session.payment_status !== "paid") {
    return false;
  }

  const orderId = extractSessionOrderId(session);
  const order = await paymentRepository.findOrderById(orderId);
  if (!order) {
    throw new PaymentError(404, "Order not found for checkout session");
  }

  const metadataOrderId = normalizeText(session.metadata?.orderId);
  if (metadataOrderId && metadataOrderId !== orderId.toHexString()) {
    throw new PaymentError(400, "Checkout session order metadata mismatch");
  }
  const metadataBuyerId = normalizeText(session.metadata?.buyerId);
  if (metadataBuyerId && normalizeId(order.buyerId) !== metadataBuyerId) {
    throw new PaymentError(400, "Checkout session buyer mismatch");
  }

  const status = getEffectiveOrderStatus(order);
  const rawStatus = normalizeText(order.status).toLowerCase();
  const rawOrderStatus = normalizeText(order.orderStatus).toLowerCase();
  if (
    status === "cancelled" ||
    rawStatus === "cancelled" ||
    rawOrderStatus === "cancelled"
  ) {
    throw new PaymentError(409, "Cancelled orders cannot be marked as paid");
  }

  const paymentStatus = getEffectivePaymentStatus(order);
  if (paymentStatus === "refunded") {
    throw new PaymentError(409, "Refunded orders cannot be marked as paid");
  }

  const financials = getOrderFinancials(order);
  if (
    typeof session.amount_total === "number" &&
    session.amount_total !== financials.amountInCents
  ) {
    throw new PaymentError(
      400,
      "Payment amount does not match the order total",
    );
  }
  if (
    session.currency &&
    session.currency.toLowerCase() !== financials.currency
  ) {
    throw new PaymentError(
      400,
      "Payment currency does not match the order currency",
    );
  }

  const paymentIntentId = getStripeId(session.payment_intent);
  const transactionId = paymentIntentId || session.id;
  const now = new Date();

  if (paymentStatus === "paid") {
    const sameTransaction =
      (paymentIntentId !== null &&
        normalizeId(order.stripePaymentIntentId) === paymentIntentId) ||
      normalizeId(order.stripeSessionId) === session.id;

    if (!sameTransaction) {
      const existingPaid =
        await paymentRepository.findPaidPaymentForOrder(orderId);
      if (!existingPaid || existingPaid.transactionId !== transactionId) {
        await paymentRepository.markPaymentFailedBySession(
          session.id,
          "Order has already been paid with a different transaction",
          now,
        );
        return false;
      }
    }

    await syncPaidPayment(
      order,
      session,
      paymentIntentId,
      transactionId,
      financials,
      now,
    );
    await markListingSoldIfNeeded(order, now);
    return false;
  }

  const updatedOrder = await paymentRepository.markOrderPaid(
    orderId,
    session.id,
    paymentIntentId,
    now,
  );

  if (!updatedOrder) {
    const refreshed = await paymentRepository.findOrderById(orderId);
    if (!refreshed) {
      throw new PaymentError(404, "Order not found for checkout session");
    }

    const refreshedPaymentStatus = getEffectivePaymentStatus(refreshed);
    if (refreshedPaymentStatus === "paid") {
      const sameTransaction =
        (paymentIntentId !== null &&
          normalizeId(refreshed.stripePaymentIntentId) === paymentIntentId) ||
        normalizeId(refreshed.stripeSessionId) === session.id;
      if (!sameTransaction) {
        const existingPaid =
          await paymentRepository.findPaidPaymentForOrder(orderId);
        if (!existingPaid || existingPaid.transactionId !== transactionId) {
          await paymentRepository.markPaymentFailedBySession(
            session.id,
            "Order has already been paid with a different transaction",
            now,
          );
          return false;
        }
      }
      await syncPaidPayment(
        refreshed,
        session,
        paymentIntentId,
        transactionId,
        financials,
        now,
      );
      await markListingSoldIfNeeded(refreshed, now);
      return false;
    }

    const refreshedStatus = getEffectiveOrderStatus(refreshed);
    if (refreshedStatus === "cancelled") {
      throw new PaymentError(409, "Cancelled orders cannot be marked as paid");
    }
    throw new PaymentError(409, "Order payment could not be confirmed");
  }

  await syncPaidPayment(
    updatedOrder,
    session,
    paymentIntentId,
    transactionId,
    financials,
    now,
  );
  await markListingSoldIfNeeded(updatedOrder, now);
  return true;
}

async function handleCheckoutFailed(
  session: Stripe.Checkout.Session,
  reason: string,
): Promise<boolean> {
  const orderId = extractSessionOrderId(session);
  const order = await paymentRepository.findOrderById(orderId);
  if (!order) {
    throw new PaymentError(404, "Order not found for checkout session");
  }

  const paymentStatus = getEffectivePaymentStatus(order);
  if (paymentStatus === "paid" || paymentStatus === "refunded") {
    return false;
  }

  const now = new Date();
  await paymentRepository.markPaymentFailedBySession(
    session.id,
    reason,
    now,
  );
  const updatedOrder = await paymentRepository.markOrderPaymentFailed(
    orderId,
    reason,
    now,
    true,
  );

  if (updatedOrder) {
    const listingId = toObjectIdOrNull(order.listingId);
    if (listingId) {
      await paymentRepository.releaseListingReservation(
        listingId,
        normalizeId(order.buyerId),
        now,
      );
    }
  }

  return Boolean(updatedOrder);
}

async function handlePaymentIntentFailed(
  paymentIntent: Stripe.PaymentIntent,
): Promise<boolean> {
  const rawOrderId = normalizeText(paymentIntent.metadata?.orderId);
  if (!rawOrderId || !OBJECT_ID_PATTERN.test(rawOrderId)) {
    return false;
  }

  const orderId = new ObjectId(rawOrderId);
  const order = await paymentRepository.findOrderById(orderId);
  if (!order) return false;

  const paymentStatus = getEffectivePaymentStatus(order);
  if (paymentStatus === "paid" || paymentStatus === "refunded") {
    return false;
  }

  const reason =
    normalizeText(paymentIntent.last_payment_error?.message) ||
    "Stripe payment attempt failed";
  const now = new Date();
  await paymentRepository.markPaymentFailedByOrder(orderId, reason, now);
  const updated = await paymentRepository.markOrderPaymentFailed(
    orderId,
    reason,
    now,
    false,
  );
  return Boolean(updated);
}

async function handleChargeRefunded(
  charge: Stripe.Charge,
): Promise<boolean> {
  const paymentIntentId = getStripeId(charge.payment_intent);
  if (!paymentIntentId) return false;

  const amount = Number(charge.amount);
  const amountRefunded = Number(charge.amount_refunded);
  const fullyRefunded =
    Boolean(charge.refunded) ||
    (Number.isFinite(amount) &&
      Number.isFinite(amountRefunded) &&
      amount > 0 &&
      amountRefunded >= amount);
  if (!fullyRefunded) return false;

  const refundAmount =
    Number.isFinite(amountRefunded) && amountRefunded > 0
      ? amountRefunded / 100
      : Number.isFinite(amount) && amount > 0
        ? amount / 100
        : 0;
  const now = new Date();
  const payment = await paymentRepository.markPaymentRefundedByPaymentIntent(
    paymentIntentId,
    refundAmount,
    now,
  );
  if (!payment) return false;

  const orderId = toObjectIdOrNull(payment.orderId);
  if (orderId) {
    await paymentRepository.markOrderRefunded(orderId, refundAmount, now);
  }
  return true;
}

async function processStripeEvent(event: Stripe.Event): Promise<boolean> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return handleCheckoutPaid(event.data.object as Stripe.Checkout.Session);
    case "checkout.session.async_payment_failed":
      return handleCheckoutFailed(
        event.data.object as Stripe.Checkout.Session,
        "Checkout payment failed",
      );
    case "checkout.session.expired":
      return handleCheckoutFailed(
        event.data.object as Stripe.Checkout.Session,
        "Checkout session expired",
      );
    case "payment_intent.payment_failed":
      return handlePaymentIntentFailed(event.data.object as Stripe.PaymentIntent);
    case "charge.refunded":
      return handleChargeRefunded(event.data.object as Stripe.Charge);
    default:
      return false;
  }
}

export async function processStripeWebhookEvent(
  event: Stripe.Event,
): Promise<PaymentWebhookResult> {
  const eventId = normalizeText(event.id);
  if (!eventId) {
    throw new PaymentError(400, "Webhook event is missing an id");
  }

  await ensurePaymentIndexes();
  const claim = await paymentRepository.claimWebhookEvent(
    eventId,
    event.type,
    new Date(),
  );
  if (!claim.claimed) {
    return { received: true, duplicate: true, processed: false };
  }

  try {
    const processed = await processStripeEvent(event);
    await paymentRepository.completeWebhookEvent(eventId, new Date());
    return { received: true, duplicate: false, processed };
  } catch (error) {
    await paymentRepository
      .failWebhookEvent(
        eventId,
        error instanceof Error ? error.message : "Webhook processing failed",
        new Date(),
      )
      .catch(() => undefined);
    throw error;
  }
}

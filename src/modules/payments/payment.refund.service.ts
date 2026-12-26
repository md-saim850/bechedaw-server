import { ObjectId } from "mongodb";
import type Stripe from "stripe";
import { stripe } from "../../config/stripe.js";
import { PaymentError } from "./payment.errors.js";
import {
  ensurePaymentIndexes,
  paymentRepository,
} from "./payment.repository.js";
import type { PaymentOrderDocument } from "./payment.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const ACTIVE_REFUND_STATUSES = new Set([
  "pending",
  "requires_action",
  "succeeded",
]);

interface OrderFinancials {
  amount: number;
  amountCents: number;
  currency: string;
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeId(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value);
}

function toObjectIdOrNull(value: unknown): ObjectId | null {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && OBJECT_ID_PATTERN.test(value)) {
    return new ObjectId(value);
  }
  return null;
}

function getStripeId(
  value: string | { id: string } | null | undefined,
): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  return typeof value.id === "string" ? value.id : null;
}

function getOrderFinancials(order: PaymentOrderDocument): OrderFinancials {
  const amount = Number(order.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new PaymentError(400, "Order amount is invalid");
  }
  const amountCents = Math.round(amount * 100);
  if (amountCents <= 0) {
    throw new PaymentError(400, "Order amount is invalid");
  }
  const currency = normalizeText(order.currency).toLowerCase() || "bdt";
  if (!/^[a-z]{3}$/.test(currency)) {
    throw new PaymentError(400, "Order currency is invalid");
  }
  return { amount, amountCents, currency };
}

function getPaymentStatus(order: PaymentOrderDocument): string {
  return normalizeText(order.paymentStatus).toLowerCase() || "unpaid";
}

function isStripeResourceMissing(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === "resource_missing",
  );
}

function getStripeErrorCode(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const code = "code" in error ? (error as { code?: unknown }).code : "";
  if (typeof code === "string") return code;
  const raw = "raw" in error ? (error as { raw?: unknown }).raw : null;
  if (raw && typeof raw === "object" && "code" in raw) {
    const rawCode = (raw as { code?: unknown }).code;
    if (typeof rawCode === "string") return rawCode;
  }
  return "";
}

function getRefundFailureMessage(error: unknown): {
  status: number;
  message: string;
} {
  switch (getStripeErrorCode(error)) {
    case "resource_missing":
      return {
        status: 409,
        message: "The Stripe payment for this order could not be found.",
      };
    case "charge_already_refunded":
      return {
        status: 409,
        message: "This payment has already been refunded in Stripe.",
      };
    case "payment_intent_unexpected_state":
      return {
        status: 409,
        message: "This Stripe payment cannot be refunded in its current state.",
      };
    case "amount_too_large":
      return {
        status: 409,
        message: "The refund amount exceeds the remaining Stripe payment.",
      };
    default:
      return {
        status: 502,
        message: "Unable to process refund with Stripe. Please try again.",
      };
  }
}

async function resolvePaymentIntentId(
  order: PaymentOrderDocument,
): Promise<string> {
  const payment = await paymentRepository.findLatestSuccessfulPaymentForOrder(
    order._id,
  );

  let paymentIntentId =
    normalizeText(payment?.stripePaymentIntentId) ||
    normalizeText(order.stripePaymentIntentId);

  if (!paymentIntentId) {
    const transactionId = normalizeText(payment?.transactionId);
    if (transactionId.startsWith("pi_")) {
      paymentIntentId = transactionId;
    }
  }

  if (paymentIntentId) return paymentIntentId;

  const sessionId =
    normalizeText(payment?.stripeSessionId) ||
    normalizeText(order.stripeSessionId);

  if (!sessionId) {
    throw new PaymentError(
      409,
      "No successful Stripe payment was found for this order.",
    );
  }

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId);
  } catch (error) {
    if (isStripeResourceMissing(error)) {
      throw new PaymentError(
        409,
        "The Stripe checkout for this order could not be found.",
      );
    }
    console.error(
      "Unable to retrieve Stripe checkout session for refund:",
      error instanceof Error ? error.message : error,
    );
    throw new PaymentError(
      502,
      "Unable to verify the Stripe payment for this order.",
    );
  }

  const metadataOrderId = normalizeText(session.metadata?.orderId);
  const referenceOrderId = normalizeText(session.client_reference_id);
  if (
    (metadataOrderId && metadataOrderId !== order._id.toHexString()) ||
    (referenceOrderId && referenceOrderId !== order._id.toHexString())
  ) {
    throw new PaymentError(
      400,
      "Stripe checkout session does not belong to this order.",
    );
  }
  const metadataBuyerId = normalizeText(session.metadata?.buyerId);
  if (
    metadataBuyerId &&
    metadataBuyerId !== normalizeId(order.buyerId)
  ) {
    throw new PaymentError(
      400,
      "Stripe checkout session buyer does not match this order.",
    );
  }
  if (session.status !== "complete" || session.payment_status !== "paid") {
    throw new PaymentError(
      409,
      "The Stripe checkout for this order has not been paid.",
    );
  }

  const sessionPaymentIntentId = getStripeId(session.payment_intent);
  if (!sessionPaymentIntentId) {
    throw new PaymentError(
      409,
      "No successful Stripe payment was found for this order.",
    );
  }
  return sessionPaymentIntentId;
}

function validatePaymentIntentForRefund(
  intent: Stripe.PaymentIntent,
  order: PaymentOrderDocument,
  financials: OrderFinancials,
) {
  if (intent.status !== "succeeded") {
    throw new PaymentError(409, "Only succeeded payments can be refunded.");
  }

  const metadataOrderId = normalizeText(intent.metadata?.orderId);
  if (metadataOrderId && metadataOrderId !== order._id.toHexString()) {
    throw new PaymentError(
      400,
      "Stripe payment does not belong to this order.",
    );
  }
  const metadataBuyerId = normalizeText(intent.metadata?.buyerId);
  if (
    metadataBuyerId &&
    metadataBuyerId !== normalizeId(order.buyerId)
  ) {
    throw new PaymentError(
      400,
      "Stripe payment buyer does not match this order.",
    );
  }

  const intentCurrency = normalizeText(intent.currency).toLowerCase();
  if (!intentCurrency || intentCurrency !== financials.currency) {
    throw new PaymentError(
      409,
      "Stripe payment currency does not match this order.",
    );
  }

  if (
    !Number.isFinite(intent.amount_received) ||
    intent.amount_received !== financials.amountCents
  ) {
    throw new PaymentError(
      409,
      "Stripe payment amount does not match this order total.",
    );
  }
}

async function listRefundsForPaymentIntent(
  paymentIntentId: string,
): Promise<Stripe.Refund[]> {
  try {
    const result = await stripe.refunds.list({
      payment_intent: paymentIntentId,
      limit: 100,
    });
    return result.data;
  } catch (error) {
    console.error(
      "Unable to list Stripe refunds:",
      error instanceof Error ? error.message : error,
    );
    throw new PaymentError(
      502,
      "Unable to verify existing Stripe refunds. Please try again.",
    );
  }
}

function getActiveRefunds(
  refunds: Stripe.Refund[],
  currency: string,
): Stripe.Refund[] {
  return refunds.filter((refund) => {
    const status = normalizeText(refund.status).toLowerCase();
    if (!ACTIVE_REFUND_STATUSES.has(status)) return false;
    const refundCurrency = normalizeText(refund.currency).toLowerCase();
    if (refundCurrency && refundCurrency !== currency) return false;
    const amount = Number(refund.amount);
    return Number.isFinite(amount) && amount > 0;
  });
}

function sumRefundAmountsCents(refunds: Stripe.Refund[]): number {
  return refunds.reduce((total, refund) => {
    const amount = Number(refund.amount);
    return total + (Number.isFinite(amount) && amount > 0 ? amount : 0);
  }, 0);
}

function pickRefundToSync(refunds: Stripe.Refund[]): Stripe.Refund | null {
  if (refunds.length === 0) return null;
  const succeeded = refunds
    .filter(
      (refund) =>
        normalizeText(refund.status).toLowerCase() === "succeeded",
    )
    .sort((left, right) => right.created - left.created);
  if (succeeded.length > 0) return succeeded[0];

  return [...refunds].sort((left, right) => right.created - left.created)[0] ??
    null;
}

function parseDateOrNull(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

async function applyRefundState(input: {
  order: PaymentOrderDocument;
  refund: Stripe.Refund;
  financials: OrderFinancials;
  actorId?: string;
  reason?: string;
  totalRefundedCents?: number;
}): Promise<boolean> {
  const { order, refund, financials } = input;
  const refundId = normalizeText(refund.id);
  if (!refundId) {
    throw new PaymentError(400, "Stripe refund is missing an id.");
  }

  const metadataOrderId = normalizeText(refund.metadata?.orderId);
  if (metadataOrderId && metadataOrderId !== order._id.toHexString()) {
    throw new PaymentError(400, "Stripe refund does not belong to this order.");
  }

  const refundCurrency = normalizeText(refund.currency).toLowerCase();
  if (refundCurrency && refundCurrency !== financials.currency) {
    throw new PaymentError(
      400,
      "Stripe refund currency does not match this order.",
    );
  }

  const refundAmountCents = Number(refund.amount);
  if (
    !Number.isFinite(refundAmountCents) ||
    refundAmountCents <= 0 ||
    refundAmountCents > financials.amountCents
  ) {
    throw new PaymentError(400, "Stripe refund amount is invalid.");
  }

  const status = normalizeText(refund.status).toLowerCase();
  const metadataReason = normalizeText(refund.metadata?.refundReason);
  const metadataActorId = normalizeText(refund.metadata?.adminId);
  const reason =
    input.reason || normalizeText(order.refundReason) || metadataReason;
  const actorId =
    input.actorId || normalizeText(order.refundedBy) || metadataActorId;
  const now = new Date();

  if (status === "succeeded") {
    const totalRefundedCents =
      input.totalRefundedCents ?? refundAmountCents;
    if (totalRefundedCents < financials.amountCents) {
      return false;
    }

    const [updatedOrder, paymentResult] = await Promise.all([
      paymentRepository.finalizeOrderRefund(order._id, {
        refundAmount: financials.amount,
        stripeRefundId: refundId,
        reason: reason || undefined,
        actorId: actorId || undefined,
        now,
      }),
      paymentRepository.finalizePaymentRefund(order._id, {
        refundAmount: financials.amount,
        stripeRefundId: refundId,
        paymentIntentId: getStripeId(refund.payment_intent),
        reason: reason || undefined,
        actorId: actorId || undefined,
        now,
      }),
    ]);

    return Boolean(updatedOrder) || paymentResult.modifiedCount > 0;
  }

  if (status === "pending" || status === "requires_action") {
    const requestedAt =
      parseDateOrNull(order.refundRequestedAt) ?? now;
    const [updatedOrder, paymentResult] = await Promise.all([
      paymentRepository.markOrderRefundProcessing(order._id, {
        stripeRefundId: refundId,
        refundAmount: financials.amount,
        reason: reason || undefined,
        actorId: actorId || undefined,
        requestedAt,
        now,
      }),
      paymentRepository.markPaymentRefundProcessing(order._id, {
        stripeRefundId: refundId,
        refundAmount: financials.amount,
        reason: reason || undefined,
        actorId: actorId || undefined,
        requestedAt,
        now,
      }),
    ]);

    return Boolean(updatedOrder) || paymentResult.modifiedCount > 0;
  }

  if (status === "failed" || status === "canceled") {
    const failureReason =
      normalizeText(refund.failure_reason) ||
      (status === "canceled"
        ? "Stripe refund was canceled."
        : "Stripe refund failed.");
    const [updatedOrder, paymentResult] = await Promise.all([
      paymentRepository.markOrderRefundFailed(order._id, {
        failureReason,
        stripeRefundId: refundId,
        now,
      }),
      paymentRepository.markPaymentRefundFailed(order._id, {
        failureReason,
        stripeRefundId: refundId,
        now,
      }),
    ]);

    return Boolean(updatedOrder) || paymentResult.modifiedCount > 0;
  }

  return false;
}

async function markRefundFailed(
  orderId: ObjectId,
  failureReason: string,
  now: Date,
) {
  await Promise.all([
    paymentRepository
      .markOrderRefundFailed(orderId, { failureReason, now })
      .catch(() => undefined),
    paymentRepository
      .markPaymentRefundFailed(orderId, { failureReason, now })
      .catch(() => undefined),
  ]);
}

export async function createStripeRefundForOrder(
  orderId: ObjectId,
  actorId: string,
  reason: string,
): Promise<void> {
  await ensurePaymentIndexes();

  const order = await paymentRepository.findOrderById(orderId);
  if (!order) {
    throw new PaymentError(404, "Order not found");
  }

  const paymentStatus = getPaymentStatus(order);
  if (paymentStatus === "refunded") {
    throw new PaymentError(409, "This order has already been refunded.");
  }
  if (paymentStatus !== "paid") {
    throw new PaymentError(
      409,
      `Only paid orders can be refunded. Current payment status is ${paymentStatus}.`,
    );
  }

  const financials = getOrderFinancials(order);
  const paymentIntentId = await resolvePaymentIntentId(order);

  let intent: Stripe.PaymentIntent;
  try {
    intent = await stripe.paymentIntents.retrieve(paymentIntentId, {
      expand: ["latest_charge"],
    });
  } catch (error) {
    if (isStripeResourceMissing(error)) {
      throw new PaymentError(
        409,
        "The Stripe payment for this order could not be found.",
      );
    }
    console.error(
      "Unable to retrieve Stripe payment intent for refund:",
      error instanceof Error ? error.message : error,
    );
    throw new PaymentError(
      502,
      "Unable to verify the Stripe payment for this order.",
    );
  }

  validatePaymentIntentForRefund(intent, order, financials);

  const existingRefunds = await listRefundsForPaymentIntent(paymentIntentId);
  const activeRefunds = getActiveRefunds(existingRefunds, financials.currency);
  const totalActiveRefundedCents = sumRefundAmountsCents(activeRefunds);

  if (totalActiveRefundedCents >= financials.amountCents) {
    const recordedRefund = pickRefundToSync(activeRefunds);
    if (recordedRefund) {
      await applyRefundState({
        order,
        refund: recordedRefund,
        financials,
        actorId,
        reason,
        totalRefundedCents: totalActiveRefundedCents,
      });
      return;
    }
  }

  const claimed = await paymentRepository.claimOrderRefund(orderId, {
    actorId,
    reason,
    refundAmount: financials.amount,
    now: new Date(),
  });

  if (!claimed) {
    const latest = await paymentRepository.findOrderById(orderId);
    if (!latest) {
      throw new PaymentError(404, "Order not found");
    }
    const latestPaymentStatus = getPaymentStatus(latest);
    if (latestPaymentStatus === "refunded") {
      throw new PaymentError(409, "This order has already been refunded.");
    }
    const refundStatus = normalizeText(latest.refundStatus).toLowerCase();
    if (refundStatus === "processing") {
      throw new PaymentError(
        409,
        "A refund is already being processed for this order.",
      );
    }
    throw new PaymentError(
      409,
      "This order is no longer eligible for a refund.",
    );
  }

  const remainingAmountCents = Math.max(
    1,
    financials.amountCents - totalActiveRefundedCents,
  );
  const refundAttempt = Math.max(
    1,
    Math.trunc(Number(claimed.refundAttempt) || 1),
  );

  let stripeRefund: Stripe.Refund;
  try {
    stripeRefund = await stripe.refunds.create(
      {
        payment_intent: paymentIntentId,
        amount: remainingAmountCents,
        reason: "requested_by_customer",
        metadata: {
          orderId: orderId.toHexString(),
          adminId: actorId,
          refundReason: reason.slice(0, 500),
        },
      },
      {
        idempotencyKey: `bechedaw-refund-${orderId.toHexString()}-${refundAttempt}`,
      },
    );
  } catch (error) {
    console.error(
      "Stripe refund creation failed:",
      error instanceof Error ? error.message : error,
    );

    if (getStripeErrorCode(error) === "charge_already_refunded") {
      try {
        const refunds = await listRefundsForPaymentIntent(paymentIntentId);
        const active = getActiveRefunds(refunds, financials.currency);
        const total = sumRefundAmountsCents(active);
        const recordedRefund = pickRefundToSync(active);
        if (recordedRefund && total >= financials.amountCents) {
          await applyRefundState({
            order: claimed,
            refund: recordedRefund,
            financials,
            actorId,
            reason,
            totalRefundedCents: total,
          });
          return;
        }
      } catch {
        // Fall through to the friendly Stripe error below.
      }
    }

    const mapped = getRefundFailureMessage(error);
    await markRefundFailed(orderId, mapped.message, new Date());
    throw new PaymentError(mapped.status, mapped.message);
  }

  const refundPaymentIntentId = getStripeId(stripeRefund.payment_intent);
  if (refundPaymentIntentId && refundPaymentIntentId !== paymentIntentId) {
    await markRefundFailed(
      orderId,
      "Stripe refund response did not match the order payment.",
      new Date(),
    );
    throw new PaymentError(
      502,
      "Stripe returned an unexpected refund response. Please contact support.",
    );
  }

  const refundCurrency = normalizeText(stripeRefund.currency).toLowerCase();
  if (refundCurrency && refundCurrency !== financials.currency) {
    await markRefundFailed(
      orderId,
      "Stripe refund currency did not match the order.",
      new Date(),
    );
    throw new PaymentError(
      502,
      "Stripe returned an unexpected refund response. Please contact support.",
    );
  }

  const createdRefundAmountCents = Number(stripeRefund.amount);
  if (
    !Number.isFinite(createdRefundAmountCents) ||
    createdRefundAmountCents !== remainingAmountCents
  ) {
    await markRefundFailed(
      orderId,
      "Stripe refund amount did not match the requested amount.",
      new Date(),
    );
    throw new PaymentError(
      502,
      "Stripe returned an unexpected refund response. Please contact support.",
    );
  }

  const totalRefundedCents =
    totalActiveRefundedCents + createdRefundAmountCents;
  await applyRefundState({
    order: claimed,
    refund: stripeRefund,
    financials,
    actorId,
    reason,
    totalRefundedCents,
  });

  const refundStatus = normalizeText(stripeRefund.status).toLowerCase();
  if (refundStatus === "failed" || refundStatus === "canceled") {
    throw new PaymentError(
      502,
      "Stripe could not process this refund. The order remains paid.",
    );
  }
}

export async function handleStripeRefundWebhook(
  refund: Stripe.Refund,
): Promise<boolean> {
  const refundId = normalizeText(refund.id);
  if (!refundId) return false;

  const paymentIntentId = getStripeId(refund.payment_intent);
  const metadataOrderId = normalizeText(refund.metadata?.orderId);

  let order: PaymentOrderDocument | null = null;

  if (metadataOrderId) {
    if (!OBJECT_ID_PATTERN.test(metadataOrderId)) {
      throw new PaymentError(
        400,
        "Stripe refund metadata contains an invalid order id.",
      );
    }
    order = await paymentRepository.findOrderById(
      new ObjectId(metadataOrderId),
    );
    if (!order) {
      throw new PaymentError(404, "Order not found for Stripe refund.");
    }
  } else if (paymentIntentId) {
    const payment = await paymentRepository.findPaymentByPaymentIntentId(
      paymentIntentId,
    );
    const orderId = toObjectIdOrNull(payment?.orderId);
    if (orderId) {
      order = await paymentRepository.findOrderById(orderId);
    }
    if (!order) {
      const paymentByRefund =
        await paymentRepository.findPaymentByRefundId(refundId);
      const refundOrderId = toObjectIdOrNull(paymentByRefund?.orderId);
      if (refundOrderId) {
        order = await paymentRepository.findOrderById(refundOrderId);
      }
    }
    if (!order) {
      order = await paymentRepository.findOrderByStripePaymentIntentId(
        paymentIntentId,
      );
    }
  }

  if (!order) return false;
  if (!paymentIntentId) {
    throw new PaymentError(400, "Stripe refund is missing a payment intent.");
  }

  const financials = getOrderFinancials(order);
  const payment = await paymentRepository.findLatestSuccessfulPaymentForOrder(
    order._id,
  );
  const expectedPaymentIntentId =
    normalizeText(payment?.stripePaymentIntentId) ||
    normalizeText(order.stripePaymentIntentId) ||
    (normalizeText(payment?.transactionId).startsWith("pi_")
      ? normalizeText(payment?.transactionId)
      : "");

  if (
    expectedPaymentIntentId &&
    expectedPaymentIntentId !== paymentIntentId
  ) {
    throw new PaymentError(
      400,
      "Stripe refund payment intent does not match this order.",
    );
  }

  const refundStatus = normalizeText(refund.status).toLowerCase();
  const existingRefundId = normalizeText(order.stripeRefundId);
  if (
    existingRefundId &&
    existingRefundId !== refundId &&
    normalizeText(order.refundStatus).toLowerCase() === "processed"
  ) {
    return false;
  }

  const refundAmountCents = Number(refund.amount);
  if (
    !Number.isFinite(refundAmountCents) ||
    refundAmountCents <= 0 ||
    refundAmountCents > financials.amountCents
  ) {
    throw new PaymentError(400, "Stripe refund amount is invalid.");
  }

  const totalRefundedCents =
    refundStatus === "succeeded" && existingRefundId === refundId
      ? financials.amountCents
      : refundAmountCents;

  return applyRefundState({
    order,
    refund,
    financials,
    totalRefundedCents,
  });
}

export async function handleChargeRefundedWebhook(
  charge: Stripe.Charge,
): Promise<boolean> {
  const paymentIntentId = getStripeId(charge.payment_intent);
  if (!paymentIntentId) return false;

  const payment = await paymentRepository.findPaymentByPaymentIntentId(
    paymentIntentId,
  );
  let order: PaymentOrderDocument | null = null;
  if (payment) {
    const orderId = toObjectIdOrNull(payment.orderId);
    if (orderId) {
      order = await paymentRepository.findOrderById(orderId);
    }
  }
  if (!order) {
    order = await paymentRepository.findOrderByStripePaymentIntentId(
      paymentIntentId,
    );
  }
  if (!order) return false;

  const financials = getOrderFinancials(order);
  const chargeCurrency = normalizeText(charge.currency).toLowerCase();
  if (chargeCurrency && chargeCurrency !== financials.currency) {
    throw new PaymentError(
      400,
      "Stripe charge currency does not match this order.",
    );
  }

  const chargeAmount = Number(charge.amount);
  const amountRefunded = Number(charge.amount_refunded);
  const fullyRefunded =
    Boolean(charge.refunded) ||
    (Number.isFinite(chargeAmount) &&
      Number.isFinite(amountRefunded) &&
      chargeAmount > 0 &&
      amountRefunded >= chargeAmount);

  if (!fullyRefunded) return false;
  if (
    Number.isFinite(chargeAmount) &&
    chargeAmount > 0 &&
    chargeAmount !== financials.amountCents
  ) {
    throw new PaymentError(
      409,
      "Stripe charge amount does not match this order total.",
    );
  }

  const existingPayment =
    await paymentRepository.findLatestSuccessfulPaymentForOrder(order._id);
  const refundFromCharge = getStripeId(charge.refunds?.data?.[0]);
  const stripeRefundId =
    normalizeText(order.stripeRefundId) ||
    normalizeText(existingPayment?.stripeRefundId) ||
    refundFromCharge;
  const reason = normalizeText(order.refundReason) || undefined;
  const actorId = normalizeText(order.refundedBy) || undefined;
  const now = new Date();

  const [updatedOrder, paymentResult] = await Promise.all([
    paymentRepository.finalizeOrderRefund(order._id, {
      refundAmount: financials.amount,
      stripeRefundId: stripeRefundId || undefined,
      reason,
      actorId,
      now,
    }),
    paymentRepository.finalizePaymentRefund(order._id, {
      refundAmount: financials.amount,
      stripeRefundId: stripeRefundId || undefined,
      paymentIntentId,
      reason,
      actorId,
      now,
    }),
  ]);

  return Boolean(updatedOrder) || paymentResult.modifiedCount > 0;
}

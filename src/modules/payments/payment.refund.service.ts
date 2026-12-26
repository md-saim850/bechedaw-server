import { ObjectId, type ClientSession } from "mongodb";
import type Stripe from "stripe";
import { stripe } from "../../config/stripe.js";
import { PaymentError } from "./payment.errors.js";
import { runPaymentTransaction } from "./payment.transaction.js";
import {
  ensurePaymentIndexes,
  paymentRepository,
} from "./payment.repository.js";
import type {
  PaymentDocument,
  PaymentOrderDocument,
  PaymentRefundDocument,
  PaymentRefundHistoryItem,
  PaymentRefundStatus,
} from "./payment.types.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const ACTIVE_REFUND_STATUSES = new Set([
  "pending",
  "requires_action",
  "succeeded",
]);
const KNOWN_STRIPE_REFUND_STATUSES = new Set([
  "pending",
  "requires_action",
  "succeeded",
  "failed",
  "canceled",
]);
const MAX_REFUND_REASON_LENGTH = 500;

interface OrderFinancials {
  amount: number;
  amountCents: number;
  currency: string;
}

interface ResolvedPayment {
  payment: PaymentDocument;
  paymentIntentId: string;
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

function toCents(value: number, fieldName = "Refund amount"): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new PaymentError(400, `${fieldName} must be greater than zero.`);
  }
  const cents = Math.round(value * 100);
  if (cents <= 0 || Math.abs(value * 100 - cents) > 0.000001) {
    throw new PaymentError(
      400,
      `${fieldName} must have at most two decimal places.`,
    );
  }
  return cents;
}

function getOrderFinancials(order: PaymentOrderDocument): OrderFinancials {
  const amount = Number(order.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new PaymentError(400, "Order amount is invalid");
  }
  const amountCents = toCents(amount, "Order amount");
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
    case "idempotency_key_in_use":
      return {
        status: 409,
        message: "A matching refund request is already being processed.",
      };
    default:
      return {
        status: 502,
        message: "Unable to process refund with Stripe. Please try again.",
      };
  }
}

function mapStripeRefundStatus(
  stripeStatus: string,
): PaymentRefundStatus {
  const normalized = stripeStatus.trim().toLowerCase();
  if (normalized === "succeeded") return "succeeded";
  if (normalized === "failed") return "failed";
  if (normalized === "canceled" || normalized === "cancelled") {
    return "canceled";
  }
  return "pending";
}

function isActiveRefundStatus(stripeStatus: string): boolean {
  return ACTIVE_REFUND_STATUSES.has(stripeStatus.trim().toLowerCase());
}

function getStripeRefundFailureReason(
  refund: Stripe.Refund,
  stripeStatus: string,
): string | null {
  const normalized = stripeStatus.trim().toLowerCase();
  if (normalized !== "failed" && normalized !== "canceled") return null;
  return (
    normalizeText(refund.failure_reason) ||
    (normalized === "canceled"
      ? "Stripe refund was canceled."
      : "Stripe refund failed.")
  );
}

function parseRefundCreatedAt(refund: Stripe.Refund): Date {
  const created = Number(refund.created);
  if (Number.isFinite(created) && created > 0) {
    return new Date(created * 1000);
  }
  return new Date();
}

function serializeRefundHistory(
  refund: PaymentRefundDocument,
): PaymentRefundHistoryItem {
  return {
    id: normalizeId(refund._id),
    orderId: normalizeId(refund.orderId),
    paymentId: refund.paymentId ? normalizeId(refund.paymentId) : null,
    paymentIntentId: refund.paymentIntentId,
    transactionId: refund.transactionId ?? null,
    stripeRefundId: refund.stripeRefundId ?? null,
    amount: refund.amount,
    amountCents: refund.amountCents,
    currency: refund.currency,
    status: refund.status,
    stripeStatus: refund.stripeStatus ?? null,
    reason: refund.reason,
    initiatedBy: refund.initiatedBy,
    attempt: refund.attempt,
    failureReason: refund.failureReason ?? null,
    createdAt: refund.createdAt.toISOString(),
    updatedAt: refund.updatedAt.toISOString(),
    processedAt: refund.processedAt ? refund.processedAt.toISOString() : null,
  };
}

async function resolvePaymentForRefund(
  order: PaymentOrderDocument,
): Promise<ResolvedPayment> {
  const payment = await paymentRepository.findLatestSuccessfulPaymentForOrder(
    order._id,
  );
  if (!payment) {
    throw new PaymentError(
      409,
      "No successful payment was found in MongoDB for this order.",
    );
  }

  const paymentStatus = normalizeText(payment.status).toLowerCase();
  if (paymentStatus !== "paid" && paymentStatus !== "refunded") {
    throw new PaymentError(
      409,
      "The stored payment for this order is not in a refundable state.",
    );
  }

  let paymentIntentId =
    normalizeText(payment.stripePaymentIntentId) ||
    (normalizeText(payment.transactionId).startsWith("pi_")
      ? normalizeText(payment.transactionId)
      : "");

  if (!paymentIntentId) {
    const sessionId =
      normalizeText(payment.stripeSessionId) ||
      normalizeText(order.stripeSessionId);
    if (!sessionId) {
      throw new PaymentError(
        409,
        "The stored payment has no Stripe payment intent or checkout session.",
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
    if (metadataBuyerId && metadataBuyerId !== normalizeId(order.buyerId)) {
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
    paymentIntentId = sessionPaymentIntentId;
  }

  return { payment, paymentIntentId };
}

function validatePaymentMatchesOrder(
  payment: PaymentDocument,
  financials: OrderFinancials,
) {
  const amount = Number(payment.amount);
  if (
    Number.isFinite(amount) &&
    amount > 0 &&
    toCents(amount, "Payment amount") !== financials.amountCents
  ) {
    throw new PaymentError(
      409,
      "The stored payment amount does not match this order total.",
    );
  }

  const currency = normalizeText(payment.currency).toLowerCase();
  if (currency && currency !== financials.currency) {
    throw new PaymentError(
      409,
      "The stored payment currency does not match this order currency.",
    );
  }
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
  if (metadataBuyerId && metadataBuyerId !== normalizeId(order.buyerId)) {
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

function sumSucceededRefundCents(refunds: Stripe.Refund[]): number {
  return refunds
    .filter(
      (refund) => normalizeText(refund.status).toLowerCase() === "succeeded",
    )
    .reduce((total, refund) => total + (Number(refund.amount) || 0), 0);
}

function validateStripeRefundBelongsToOrder(
  refund: Stripe.Refund,
  order: PaymentOrderDocument,
  financials: OrderFinancials,
  expectedPaymentIntentId?: string | null,
) {
  const refundId = normalizeText(refund.id);
  if (!refundId) {
    throw new PaymentError(400, "Stripe refund is missing an id.");
  }

  const metadataOrderId = normalizeText(refund.metadata?.orderId);
  if (metadataOrderId && metadataOrderId !== order._id.toHexString()) {
    throw new PaymentError(400, "Stripe refund does not belong to this order.");
  }

  const refundPaymentIntentId = getStripeId(refund.payment_intent);
  if (
    expectedPaymentIntentId &&
    refundPaymentIntentId &&
    refundPaymentIntentId !== expectedPaymentIntentId
  ) {
    throw new PaymentError(
      400,
      "Stripe refund payment intent does not match this order.",
    );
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
}

function sumHistoryRefundCents(
  history: PaymentRefundDocument[],
  status: PaymentRefundStatus,
): number {
  return history
    .filter((item) => item.status === status)
    .reduce((total, item) => total + item.amountCents, 0);
}

function getLatestHistoryByStatus(
  history: PaymentRefundDocument[],
  statuses: PaymentRefundStatus[],
): PaymentRefundDocument | null {
  return (
    history.find((item) => statuses.includes(item.status)) ?? null
  );
}

async function upsertRefundHistoryFromStripe(
  order: PaymentOrderDocument,
  refund: Stripe.Refund,
  financials: OrderFinancials,
  options: {
    reason?: string;
    actorId?: string;
    paymentId?: ObjectId | null;
    paymentIntentId?: string | null;
    attempt?: number;
    idempotencyKey?: string;
    dbSession?: ClientSession;
    now?: Date;
  } = {},
): Promise<PaymentRefundDocument> {
  validateStripeRefundBelongsToOrder(
    refund,
    order,
    financials,
    options.paymentIntentId,
  );

  const now = options.now ?? new Date();
  const refundId = normalizeText(refund.id);
  const stripeStatus =
    normalizeText(refund.status).toLowerCase() || "pending";
  if (!KNOWN_STRIPE_REFUND_STATUSES.has(stripeStatus)) {
    throw new PaymentError(
      502,
      "Stripe returned an unknown refund status.",
    );
  }

  const dbStatus = mapStripeRefundStatus(stripeStatus);
  const active = dbStatus === "pending";
  const failureReason = getStripeRefundFailureReason(refund, stripeStatus);
  const refundAmountCents = Number(refund.amount);
  const refundAmount = refundAmountCents / 100;
  const metadataReason = normalizeText(refund.metadata?.refundReason);
  const metadataActorId = normalizeText(refund.metadata?.adminId);

  let existing =
    await paymentRepository.findRefundHistoryByStripeRefundId(
      refundId,
      options.dbSession,
    );

  if (!existing) {
    const activeHistory =
      await paymentRepository.findActiveRefundHistoryForOrder(
        order._id,
        options.dbSession,
      );
    if (
      activeHistory?._id &&
      !normalizeText(activeHistory.stripeRefundId) &&
      activeHistory.amountCents === refundAmountCents
    ) {
      // Adopt a pending attempt that was persisted before Stripe returned the
      // refund id, so webhooks arriving during creation stay idempotent.
      existing = activeHistory;
    }
  }

  if (existing?._id) {
    const update: Partial<PaymentRefundDocument> = {
      stripeRefundId: refundId,
      stripeStatus,
      status: dbStatus,
      active,
      failureReason,
      processedAt: active ? null : (existing.processedAt ?? now),
      updatedAt: now,
    };
    if (!existing.reason && (options.reason || metadataReason)) {
      update.reason = options.reason || metadataReason;
    }
    if (!existing.initiatedBy && (options.actorId || metadataActorId)) {
      update.initiatedBy = options.actorId || metadataActorId;
    }

    await paymentRepository.updateRefundHistoryById(
      existing._id,
      update,
      options.dbSession,
    );
    return { ...existing, ...update };
  }

  const attempt = Math.max(
    1,
    Math.trunc(options.attempt ?? (Number(order.refundAttempt) || 1)),
  );
  const historyDoc: PaymentRefundDocument = {
    orderId: order._id,
    paymentId: options.paymentId ?? null,
    paymentIntentId:
      options.paymentIntentId ||
      getStripeId(refund.payment_intent) ||
      normalizeText(order.stripePaymentIntentId) ||
      "",
    transactionId: null,
    amount: refundAmount,
    amountCents: refundAmountCents,
    currency: financials.currency,
    status: dbStatus,
    stripeRefundId: refundId,
    stripeStatus,
    idempotencyKey:
      options.idempotencyKey ||
      `stripe-refund-${refundId}`,
    reason:
      options.reason ||
      metadataReason ||
      normalizeText(order.refundReason) ||
      "Stripe refund",
    initiatedBy:
      options.actorId ||
      metadataActorId ||
      normalizeText(order.refundedBy) ||
      "stripe",
    attempt,
    active,
    failureReason,
    createdAt: existing?.createdAt ?? parseRefundCreatedAt(refund),
    updatedAt: now,
    processedAt: active ? null : now,
  };

  const result = await paymentRepository.createRefundHistory(
    historyDoc,
    options.dbSession,
  );
  return { ...historyDoc, _id: result.insertedId };
}

async function syncExistingStripeRefundsToHistory(
  order: PaymentOrderDocument,
  payment: PaymentDocument,
  refunds: Stripe.Refund[],
  financials: OrderFinancials,
  options: { dbSession?: ClientSession; now?: Date } = {},
) {
  for (const refund of refunds) {
    await upsertRefundHistoryFromStripe(order, refund, financials, {
      paymentId: payment._id ?? null,
      paymentIntentId: payment.stripePaymentIntentId ?? null,
      dbSession: options.dbSession,
      now: options.now,
    });
  }
}

async function markHistoryAttemptFailed(
  historyId: ObjectId | null,
  failureReason: string,
  now: Date,
  dbSession?: ClientSession,
) {
  if (!historyId) return;
  await paymentRepository.updateRefundHistoryById(
    historyId,
    {
      status: "failed",
      stripeStatus: "failed",
      active: false,
      failureReason,
      processedAt: now,
      updatedAt: now,
    },
    dbSession,
  );
}

async function reconcileRefundStateFromHistory(
  order: PaymentOrderDocument,
  options: {
    financials?: OrderFinancials;
    invoiceStripeRefundId?: string | null;
    reason?: string;
    actorId?: string;
    dbSession?: ClientSession;
    now?: Date;
  } = {},
): Promise<boolean> {
  const financials = options.financials ?? getOrderFinancials(order);
  const now = options.now ?? new Date();
  const history = await paymentRepository.findRefundHistoryByOrderId(
    order._id,
    options.dbSession,
  );

  const succeededCents = sumHistoryRefundCents(history, "succeeded");
  const pendingCents = sumHistoryRefundCents(history, "pending");
  if (
    succeededCents + pendingCents >
    financials.amountCents
  ) {
    throw new PaymentError(
      409,
      "Refund history exceeds the original payment amount.",
    );
  }

  const latestSucceeded = getLatestHistoryByStatus(history, ["succeeded"]);
  const latestPending = getLatestHistoryByStatus(history, ["pending"]);
  const latestFailed = getLatestHistoryByStatus(history, [
    "failed",
    "canceled",
  ]);

  if (succeededCents >= financials.amountCents) {
    const stripeRefundId =
      options.invoiceStripeRefundId ||
      latestSucceeded?.stripeRefundId ||
      undefined;
    const reason =
      options.reason || latestSucceeded?.reason || undefined;
    const actorId =
      options.actorId || latestSucceeded?.initiatedBy || undefined;

    const updatedOrder = await paymentRepository.finalizeOrderRefund(
      order._id,
      {
        refundAmount: financials.amount,
        fullRefund: true,
        stripeRefundId,
        reason,
        actorId,
        now,
      },
      options.dbSession,
    );
    const paymentResult = await paymentRepository.finalizePaymentRefund(
      order._id,
      {
        refundAmount: financials.amount,
        fullRefund: true,
        stripeRefundId,
        paymentIntentId: latestSucceeded?.paymentIntentId,
        reason,
        actorId,
        now,
      },
      options.dbSession,
    );

    return Boolean(updatedOrder) || paymentResult.modifiedCount > 0;
  }

  if (pendingCents > 0 && latestPending) {
    const totalIncludingPending = (succeededCents + pendingCents) / 100;
    const reason = latestPending.reason || options.reason || undefined;
    const actorId =
      latestPending.initiatedBy || options.actorId || undefined;
    const requestedAt =
      latestPending.createdAt instanceof Date
        ? latestPending.createdAt
        : now;

    const updatedOrder = await paymentRepository.markOrderRefundProcessing(
      order._id,
      {
        stripeRefundId: latestPending.stripeRefundId ?? "",
        refundAmount: totalIncludingPending,
        reason,
        actorId,
        requestedAt,
        now,
      },
      options.dbSession,
    );
    const paymentResult =
      await paymentRepository.markPaymentRefundProcessing(
        order._id,
        {
          stripeRefundId: latestPending.stripeRefundId ?? "",
          refundAmount: totalIncludingPending,
          reason,
          actorId,
          requestedAt,
          now,
        },
        options.dbSession,
      );

    return Boolean(updatedOrder) || paymentResult.modifiedCount > 0;
  }

  const failedLatestIsNewer =
    latestFailed &&
    (!latestSucceeded ||
      latestFailed.createdAt.getTime() >=
        latestSucceeded.createdAt.getTime());
  const failureReason = latestFailed?.failureReason || "Stripe refund failed.";

  if (succeededCents > 0) {
    if (failedLatestIsNewer) {
      const refundAmount = succeededCents / 100;
      const updatedOrder = await paymentRepository.markOrderRefundFailed(
        order._id,
        {
          failureReason,
          refundAmount,
          stripeRefundId: latestFailed?.stripeRefundId,
          now,
        },
        options.dbSession,
      );
      const paymentResult = await paymentRepository.markPaymentRefundFailed(
        order._id,
        {
          failureReason,
          refundAmount,
          stripeRefundId: latestFailed?.stripeRefundId,
          now,
        },
        options.dbSession,
      );
      return Boolean(updatedOrder) || paymentResult.modifiedCount > 0;
    }

    const reason = latestSucceeded?.reason || undefined;
    const actorId = latestSucceeded?.initiatedBy || undefined;
    const updatedOrder = await paymentRepository.finalizeOrderRefund(
      order._id,
      {
        refundAmount: succeededCents / 100,
        fullRefund: false,
        stripeRefundId: latestSucceeded?.stripeRefundId,
        reason,
        actorId,
        now,
      },
      options.dbSession,
    );
    const paymentResult = await paymentRepository.finalizePaymentRefund(
      order._id,
      {
        refundAmount: succeededCents / 100,
        fullRefund: false,
        stripeRefundId: latestSucceeded?.stripeRefundId,
        paymentIntentId: latestSucceeded?.paymentIntentId,
        reason,
        actorId,
        now,
      },
      options.dbSession,
    );
    return Boolean(updatedOrder) || paymentResult.modifiedCount > 0;
  }

  const updatedOrder = await paymentRepository.markOrderRefundFailed(
    order._id,
    {
      failureReason,
      refundAmount: 0,
      stripeRefundId: latestFailed?.stripeRefundId,
      now,
    },
    options.dbSession,
  );
  const paymentResult = await paymentRepository.markPaymentRefundFailed(
    order._id,
    {
      failureReason,
      refundAmount: 0,
      stripeRefundId: latestFailed?.stripeRefundId,
      now,
    },
    options.dbSession,
  );
  return Boolean(updatedOrder) || paymentResult.modifiedCount > 0;
}

function verifyStripeRefundResult(
  refund: Stripe.Refund,
  expected: {
    orderId: ObjectId;
    paymentIntentId: string;
    amountCents: number;
    currency: string;
  },
) {
  const refundId = normalizeText(refund.id);
  if (!refundId) {
    throw new PaymentError(502, "Stripe returned a refund without an id.");
  }

  const refundIntentId = getStripeId(refund.payment_intent);
  if (refundIntentId && refundIntentId !== expected.paymentIntentId) {
    throw new PaymentError(
      502,
      "Stripe returned an unexpected payment intent for this refund.",
    );
  }

  const metadataOrderId = normalizeText(refund.metadata?.orderId);
  if (metadataOrderId && metadataOrderId !== expected.orderId.toHexString()) {
    throw new PaymentError(
      502,
      "Stripe returned a refund for a different order.",
    );
  }

  const currency = normalizeText(refund.currency).toLowerCase();
  if (currency && currency !== expected.currency) {
    throw new PaymentError(
      502,
      "Stripe returned a refund with an unexpected currency.",
    );
  }

  const amount = Number(refund.amount);
  if (!Number.isFinite(amount) || amount !== expected.amountCents) {
    throw new PaymentError(
      502,
      "Stripe returned a refund with an unexpected amount.",
    );
  }

  const status = normalizeText(refund.status).toLowerCase();
  if (!KNOWN_STRIPE_REFUND_STATUSES.has(status)) {
    throw new PaymentError(
      502,
      "Stripe returned an unknown refund status.",
    );
  }
}

async function retrieveVerifiedRefund(
  createdRefund: Stripe.Refund,
): Promise<Stripe.Refund> {
  const refundId = normalizeText(createdRefund.id);
  if (!refundId) return createdRefund;

  try {
    return await stripe.refunds.retrieve(refundId);
  } catch (error) {
    // The creation response already contains verified state; a transient
    // retrieval failure must not trigger a second refund attempt.
    console.error(
      "Unable to re-verify Stripe refund after creation:",
      error instanceof Error ? error.message : error,
    );
    return createdRefund;
  }
}

export async function getOrderRefundHistory(
  orderId: ObjectId,
): Promise<PaymentRefundHistoryItem[]> {
  const history = await paymentRepository.findRefundHistoryByOrderId(orderId);
  return history.map(serializeRefundHistory);
}

interface CreateRefundOptions {
  /** Optional requested amount from the client. Always verified server-side. */
  amount?: number;
  idempotencyKey?: string;
}

export async function createStripeRefundForOrder(
  orderId: ObjectId,
  actorId: string,
  rawReason: string,
  options: CreateRefundOptions = {},
): Promise<void> {
  await ensurePaymentIndexes();

  const reason = normalizeText(rawReason);
  if (reason.length < 3 || reason.length > MAX_REFUND_REASON_LENGTH) {
    throw new PaymentError(
      400,
      "Refund reason must be between 3 and 500 characters.",
    );
  }
  if (!normalizeText(actorId)) {
    throw new PaymentError(400, "Refund actor is required.");
  }

  const order = await paymentRepository.findOrderById(orderId);
  if (!order) {
    throw new PaymentError(404, "Order not found");
  }

  const paymentStatus = getPaymentStatus(order);
  if (paymentStatus === "refunded") {
    throw new PaymentError(
      409,
      "This order has already been fully refunded.",
    );
  }
  if (paymentStatus !== "paid") {
    throw new PaymentError(
      409,
      `Only paid orders can be refunded. Current payment status is ${paymentStatus}.`,
    );
  }

  const financials = getOrderFinancials(order);
  const { payment, paymentIntentId } =
    await resolvePaymentForRefund(order);
  validatePaymentMatchesOrder(payment, financials);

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
  const succeededCents = sumSucceededRefundCents(activeRefunds);
  const activeCents = sumRefundAmountsCents(activeRefunds);
  const pendingRefunds = activeRefunds.filter(
    (refund) =>
      normalizeText(refund.status).toLowerCase() !== "succeeded",
  );

  if (pendingRefunds.length > 0) {
    // Persist any pending Stripe refund into history and expose processing
    // state before rejecting a duplicate attempt.
    await runPaymentTransaction(async (dbSession) => {
      await syncExistingStripeRefundsToHistory(
        order,
        payment,
        activeRefunds,
        financials,
        { dbSession },
      );
      await reconcileRefundStateFromHistory(order, {
        financials,
        dbSession,
      });
    });
    throw new PaymentError(
      409,
      "A refund is already being processed for this order.",
    );
  }

  if (succeededCents >= financials.amountCents) {
    await runPaymentTransaction(async (dbSession) => {
      await syncExistingStripeRefundsToHistory(
        order,
        payment,
        activeRefunds,
        financials,
        { dbSession },
      );
      await reconcileRefundStateFromHistory(order, {
        financials,
        dbSession,
      });
    });
    throw new PaymentError(
      409,
      "This order has already been fully refunded.",
    );
  }

  const remainingCents = financials.amountCents - succeededCents;
  if (remainingCents <= 0) {
    throw new PaymentError(
      409,
      "This order has no remaining refundable balance.",
    );
  }

  const requestedCents =
    options.amount === undefined
      ? remainingCents
      : toCents(options.amount);
  if (requestedCents > remainingCents) {
    throw new PaymentError(
      400,
      "Refund amount cannot exceed the remaining refundable balance.",
    );
  }

  if (succeededCents > 0) {
    // Make sure every Stripe-side refund is represented in MongoDB history
    // before calculating the next cumulative refund state.
    await runPaymentTransaction(async (dbSession) => {
      await syncExistingStripeRefundsToHistory(
        order,
        payment,
        existingRefunds,
        financials,
        { dbSession },
      );
      await reconcileRefundStateFromHistory(order, {
        financials,
        dbSession,
      });
    });
  }

  const activeHistory =
    await paymentRepository.findActiveRefundHistoryForOrder(order._id);
  if (activeHistory) {
    throw new PaymentError(
      409,
      "A refund is already being processed for this order.",
    );
  }

  const claimed = await paymentRepository.claimOrderRefund(orderId, {
    actorId,
    reason,
    refundAmount: (succeededCents + requestedCents) / 100,
    now: new Date(),
  });

  if (!claimed) {
    const latest = await paymentRepository.findOrderById(orderId);
    if (!latest) {
      throw new PaymentError(404, "Order not found");
    }
    const latestPaymentStatus = getPaymentStatus(latest);
    if (latestPaymentStatus === "refunded") {
      throw new PaymentError(
        409,
        "This order has already been fully refunded.",
      );
    }
    const refundStatus = normalizeText(latest.refundStatus).toLowerCase();
    if (refundStatus === "processing" || refundStatus === "pending") {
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

  const attempt = Math.max(1, Math.trunc(Number(claimed.refundAttempt) || 1));
  const idempotencyKey =
    options.idempotencyKey?.trim() ||
    `bechedaw-refund-${orderId.toHexString()}-${attempt}`;

  let historyId: ObjectId;
  try {
    const createdHistory = await paymentRepository.createRefundHistory({
      orderId,
      paymentId: payment._id ?? null,
      paymentIntentId,
      transactionId: normalizeText(payment.transactionId) || null,
      amount: requestedCents / 100,
      amountCents: requestedCents,
      currency: financials.currency,
      status: "pending",
      stripeRefundId: null,
      stripeStatus: "creating",
      idempotencyKey,
      reason,
      initiatedBy: actorId,
      attempt,
      active: true,
      failureReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      processedAt: null,
    });
    historyId = createdHistory.insertedId;
  } catch (error) {
    await markHistoryAttemptFailed(
      null,
      "Unable to start refund attempt.",
      new Date(),
    );
    await paymentRepository
      .markOrderRefundFailed(orderId, {
        failureReason: "Unable to start refund attempt.",
        refundAmount: succeededCents / 100,
        now: new Date(),
      })
      .catch(() => undefined);
    await paymentRepository
      .markPaymentRefundFailed(orderId, {
        failureReason: "Unable to start refund attempt.",
        refundAmount: succeededCents / 100,
        now: new Date(),
      })
      .catch(() => undefined);
    console.error("Unable to create refund history record", error);
    throw new PaymentError(
      409,
      "Unable to start refund attempt. Please refresh and try again.",
    );
  }

  let stripeRefund: Stripe.Refund;
  try {
    stripeRefund = await stripe.refunds.create(
      {
        payment_intent: paymentIntentId,
        amount: requestedCents,
        reason: "requested_by_customer",
        metadata: {
          orderId: orderId.toHexString(),
          adminId: actorId,
          refundReason: reason.slice(0, 500),
        },
      },
      { idempotencyKey },
    );
  } catch (error) {
    console.error(
      "Stripe refund creation failed:",
      error instanceof Error ? error.message : error,
    );

    const mapped = getRefundFailureMessage(error);
    if (getStripeErrorCode(error) === "charge_already_refunded") {
      try {
        const refreshedRefunds =
          await listRefundsForPaymentIntent(paymentIntentId);
        const active = getActiveRefunds(
          refreshedRefunds,
          financials.currency,
        );
        await markHistoryAttemptFailed(historyId, mapped.message, new Date());
        await runPaymentTransaction(async (dbSession) => {
          await syncExistingStripeRefundsToHistory(
            order,
            payment,
            active,
            financials,
            { dbSession },
          );
          await reconcileRefundStateFromHistory(order, {
            financials,
            dbSession,
          });
        });
        const totalActiveCents = sumRefundAmountsCents(active);
        if (totalActiveCents >= financials.amountCents) {
          return;
        }
      } catch (syncError) {
        if (syncError instanceof PaymentError) throw syncError;
      }
    }

    await markHistoryAttemptFailed(historyId, mapped.message, new Date());
    await reconcileRefundStateFromHistory(order, {
      financials,
      actorId,
      reason,
    }).catch(() => undefined);
    throw new PaymentError(mapped.status, mapped.message);
  }

  const verifiedRefund = await retrieveVerifiedRefund(stripeRefund);
  try {
    verifyStripeRefundResult(verifiedRefund, {
      orderId,
      paymentIntentId,
      amountCents: requestedCents,
      currency: financials.currency,
    });
  } catch (error) {
    const message =
      error instanceof PaymentError
        ? error.message
        : "Stripe returned an unexpected refund response.";
    await markHistoryAttemptFailed(historyId, message, new Date());
    await reconcileRefundStateFromHistory(order, {
      financials,
      actorId,
      reason,
    }).catch(() => undefined);
    throw new PaymentError(502, message);
  }

  const stripeStatus =
    normalizeText(verifiedRefund.status).toLowerCase() || "pending";
  const dbStatus = mapStripeRefundStatus(stripeStatus);
  const active = dbStatus === "pending";
  const failureReason = getStripeRefundFailureReason(
    verifiedRefund,
    stripeStatus,
  );
  const now = new Date();

  await runPaymentTransaction(async (dbSession) => {
    await paymentRepository.updateRefundHistoryById(
      historyId,
      {
        stripeRefundId: normalizeText(verifiedRefund.id) || null,
        stripeStatus,
        status: dbStatus,
        active,
        failureReason,
        processedAt: active ? null : now,
        updatedAt: now,
      },
      dbSession,
    );
    await reconcileRefundStateFromHistory(order, {
      financials,
      actorId,
      reason,
      dbSession,
      now,
    });
  });

  if (dbStatus === "failed" || dbStatus === "canceled") {
    throw new PaymentError(
      502,
      "Stripe could not process this refund. The order remains paid.",
    );
  }
}

export async function handleStripeRefundWebhook(
  refund: Stripe.Refund,
  dbSession?: ClientSession,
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
      dbSession,
    );
    if (!order) {
      throw new PaymentError(404, "Order not found for Stripe refund.");
    }
  } else if (paymentIntentId) {
    const payment = await paymentRepository.findPaymentByPaymentIntentId(
      paymentIntentId,
      dbSession,
    );
    const orderId = toObjectIdOrNull(payment?.orderId);
    if (orderId) {
      order = await paymentRepository.findOrderById(orderId, dbSession);
    }
    if (!order) {
      const paymentByRefund =
        await paymentRepository.findPaymentByRefundId(refundId, dbSession);
      const refundOrderId = toObjectIdOrNull(paymentByRefund?.orderId);
      if (refundOrderId) {
        order = await paymentRepository.findOrderById(
          refundOrderId,
          dbSession,
        );
      }
    }
    if (!order) {
      order = await paymentRepository.findOrderByStripePaymentIntentId(
        paymentIntentId,
        dbSession,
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
    dbSession,
  );
  if (!payment) {
    throw new PaymentError(
      409,
      "No successful payment was found in MongoDB for this order.",
    );
  }
  validatePaymentMatchesOrder(payment, financials);

  const expectedPaymentIntentId =
    normalizeText(payment.stripePaymentIntentId) ||
    normalizeText(order.stripePaymentIntentId) ||
    (normalizeText(payment.transactionId).startsWith("pi_")
      ? normalizeText(payment.transactionId)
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

  validateStripeRefundBelongsToOrder(
    refund,
    order,
    financials,
    expectedPaymentIntentId || paymentIntentId,
  );

  const history = await upsertRefundHistoryFromStripe(
    order,
    refund,
    financials,
    {
      paymentId: payment._id ?? null,
      paymentIntentId: expectedPaymentIntentId || paymentIntentId,
      dbSession,
    },
  );
  if (!history._id) {
    throw new PaymentError(500, "Unable to persist refund history.");
  }

  return reconcileRefundStateFromHistory(order, {
    financials,
    dbSession,
  });
}

export async function handleChargeRefundedWebhook(
  charge: Stripe.Charge,
  dbSession?: ClientSession,
): Promise<boolean> {
  const paymentIntentId = getStripeId(charge.payment_intent);
  if (!paymentIntentId) return false;

  const payment = await paymentRepository.findPaymentByPaymentIntentId(
    paymentIntentId,
    dbSession,
  );
  let order: PaymentOrderDocument | null = null;
  if (payment) {
    const orderId = toObjectIdOrNull(payment.orderId);
    if (orderId) {
      order = await paymentRepository.findOrderById(orderId, dbSession);
    }
  }
  if (!order) {
    order = await paymentRepository.findOrderByStripePaymentIntentId(
      paymentIntentId,
      dbSession,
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

  const amountRefunded = Number(charge.amount_refunded);
  if (!Number.isFinite(amountRefunded) || amountRefunded <= 0) {
    return false;
  }

  const refundList = Array.isArray(charge.refunds?.data)
    ? charge.refunds.data
    : [];
  const validRefunds = refundList.filter(
    (refund): refund is Stripe.Refund =>
      Boolean(refund && normalizeText(refund.id)),
  );

  if (validRefunds.length > 0) {
    let changed = false;
    for (const refund of validRefunds) {
      const refundWithIntent = refund.payment_intent
        ? refund
        : ({ ...refund, payment_intent: paymentIntentId } as Stripe.Refund);
      changed =
        (await handleStripeRefundWebhook(refundWithIntent, dbSession)) ||
        changed;
    }
    return changed;
  }

  // Fallback when Stripe sends a charge that is fully refunded without
  // expanded refund objects. Refund webhooks normally carry the detail.
  const fullyRefunded =
    Boolean(charge.refunded) ||
    (Number.isFinite(chargeAmount) &&
      chargeAmount > 0 &&
      amountRefunded >= chargeAmount);
  if (!fullyRefunded) return false;

  const latestPayment =
    await paymentRepository.findLatestSuccessfulPaymentForOrder(
      order._id,
      dbSession,
    );
  const stripeRefundId =
    normalizeText(order.stripeRefundId) ||
    normalizeText(latestPayment?.stripeRefundId) ||
    undefined;
  const now = new Date();
  const updatedOrder = await paymentRepository.finalizeOrderRefund(
    order._id,
    {
      refundAmount: financials.amount,
      fullRefund: true,
      stripeRefundId,
      reason: normalizeText(order.refundReason) || undefined,
      actorId: normalizeText(order.refundedBy) || undefined,
      now,
    },
    dbSession,
  );
  const paymentResult = await paymentRepository.finalizePaymentRefund(
    order._id,
    {
      refundAmount: financials.amount,
      fullRefund: true,
      stripeRefundId,
      paymentIntentId,
      reason: normalizeText(order.refundReason) || undefined,
      actorId: normalizeText(order.refundedBy) || undefined,
      now,
    },
    dbSession,
  );

  return Boolean(updatedOrder) || paymentResult.modifiedCount > 0;
}

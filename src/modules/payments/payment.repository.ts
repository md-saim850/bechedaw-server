import { ObjectId, type Filter } from "mongodb";
import { db } from "../../config/database.js";
import type {
  NewPaymentOrder,
  PaymentDocument,
  PaymentListingDocument,
  PaymentOrderDocument,
  StripeWebhookEventDocument,
} from "./payment.types.js";

const ordersCollection = () =>
  db.collection<PaymentOrderDocument>("orders");
const listingsCollection = () =>
  db.collection<PaymentListingDocument>("listings");
const paymentsCollection = () =>
  db.collection<PaymentDocument>("payments");
const webhookEventsCollection = () =>
  db.collection<StripeWebhookEventDocument>("stripeWebhookEvents");

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function orderIdFilter(orderId: ObjectId): Filter<PaymentOrderDocument> {
  return {
    $or: [{ _id: orderId }],
  };
}

function paymentOrderIdFilter(
  orderId: ObjectId,
): Filter<PaymentDocument> {
  return {
    $or: [
      { orderId },
      { orderId: orderId.toHexString() },
    ],
  };
}

const WEBHOOK_PROCESSING_STALE_MS = 5 * 60 * 1000;

let paymentIndexesPromise: Promise<void> | null = null;

export function ensurePaymentIndexes(): Promise<void> {
  if (!paymentIndexesPromise) {
    paymentIndexesPromise = Promise.all([
      paymentsCollection().createIndex(
        { transactionId: 1 },
        {
          name: "uniq_payment_transaction_id",
          unique: true,
          partialFilterExpression: {
            transactionId: { $type: "string" },
          },
        },
      ),
      paymentsCollection().createIndex(
        { stripeSessionId: 1 },
        { name: "idx_payment_stripe_session_id" },
      ),
      paymentsCollection().createIndex(
        { orderId: 1, createdAt: -1 },
        { name: "idx_payment_order_created" },
      ),
      paymentsCollection().createIndex(
        { stripePaymentIntentId: 1 },
        { name: "idx_payment_stripe_payment_intent_id" },
      ),
      paymentsCollection().createIndex(
        { stripeRefundId: 1 },
        { name: "idx_payment_stripe_refund_id" },
      ),
    ])
      .then(() => undefined)
      .catch((error) => {
        paymentIndexesPromise = null;
        console.error("Unable to ensure payment indexes", error);
      });
  }

  return paymentIndexesPromise;
}

export const paymentRepository = {
  findOrderById(orderId: ObjectId) {
    return ordersCollection().findOne({ _id: orderId });
  },

  findListingById(listingId: ObjectId) {
    return listingsCollection().findOne({ _id: listingId });
  },

  reserveListing(
    listingId: ObjectId,
    buyerId: string,
    now: Date,
  ) {
    return listingsCollection().findOneAndUpdate(
      {
        _id: listingId,
        status: { $in: ["approved", "active"] },
        isDeleted: { $ne: true },
        $expr: {
          $ne: [
            {
              $convert: {
                input: "$sellerId",
                to: "string",
                onError: null,
                onNull: null,
              },
            },
            buyerId,
          ],
        },
      },
      {
        $set: {
          status: "reserved",
          reservedAt: now,
          reservedBy: buyerId,
          updatedAt: now,
        },
      },
      { returnDocument: "after" },
    );
  },

  releaseListingReservation(
    listingId: ObjectId,
    buyerId: string,
    now: Date,
  ) {
    return listingsCollection().updateOne(
      {
        _id: listingId,
        status: "reserved",
        reservedBy: buyerId,
      },
      {
        $set: { status: "approved", updatedAt: now },
        $unset: { reservedAt: "", reservedBy: "" },
      },
    );
  },

  markListingSold(listingId: ObjectId, now: Date) {
    return listingsCollection().updateOne(
      {
        _id: listingId,
        status: "reserved",
      },
      {
        $set: { status: "sold", updatedAt: now },
        $unset: { reservedAt: "", reservedBy: "" },
      },
    );
  },

  async createOrder(order: NewPaymentOrder): Promise<ObjectId> {
    const result = await ordersCollection().insertOne(
      order as PaymentOrderDocument,
    );
    return result.insertedId;
  },

  updateOrderShippingAddress(
    orderId: ObjectId,
    shippingAddress: string,
    now: Date,
  ) {
    return ordersCollection().updateOne(
      { _id: orderId },
      { $set: { shippingAddress, updatedAt: now } },
    );
  },

  markNewOrderFailed(orderId: ObjectId, now: Date) {
    return ordersCollection().updateOne(
      { _id: orderId },
      {
        $set: {
          status: "cancelled",
          paymentStatus: "failed",
          cancelledAt: now,
          updatedAt: now,
        },
        $unset: { checkoutLockUntil: "" },
      },
    );
  },

  acquireCheckoutLock(
    orderId: ObjectId,
    buyerId: string,
    lockUntil: Date,
    now: Date,
  ) {
    return ordersCollection().findOneAndUpdate(
      {
        ...orderIdFilter(orderId),
        $expr: {
          $and: [
            {
              $eq: [
                {
                  $convert: {
                    input: "$buyerId",
                    to: "string",
                    onError: null,
                    onNull: null,
                  },
                },
                buyerId,
              ],
            },
          ],
        },
        paymentStatus: { $nin: ["paid", "refunded"] },
        status: { $nin: ["cancelled"] },
        orderStatus: { $nin: ["cancelled"] },
        $and: [
          {
            $or: [
              { checkoutLockUntil: { $exists: false } },
              { checkoutLockUntil: { $type: "null" } },
              { checkoutLockUntil: "" },
              { checkoutLockUntil: { $lt: now } },
            ],
          },
        ],
      },
      {
        $set: { checkoutLockUntil: lockUntil, updatedAt: now },
        $inc: { paymentAttempt: 1 },
      },
      { returnDocument: "after" },
    );
  },

  releaseCheckoutLock(orderId: ObjectId) {
    return ordersCollection().updateOne(
      { _id: orderId },
      { $unset: { checkoutLockUntil: "" } },
    );
  },

  attachCheckoutSession(
    orderId: ObjectId,
    sessionId: string,
    now: Date,
  ) {
    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        paymentStatus: { $nin: ["paid", "refunded"] },
      },
      {
        $set: {
          stripeSessionId: sessionId,
          updatedAt: now,
        },
        $unset: { checkoutLockUntil: "" },
      },
      { returnDocument: "after" },
    );
  },

  markOrderPaid(
    orderId: ObjectId,
    sessionId: string,
    paymentIntentId: string | null,
    now: Date,
  ) {
    const update: Record<string, unknown> = {
      status: "confirmed",
      paymentStatus: "paid",
      paidAt: now,
      stripeSessionId: sessionId,
      updatedAt: now,
    };
    if (paymentIntentId) {
      update.stripePaymentIntentId = paymentIntentId;
    }

    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        paymentStatus: { $nin: ["paid", "refunded"] },
        status: { $nin: ["cancelled"] },
        orderStatus: { $nin: ["cancelled"] },
      },
      {
        $set: update,
        $unset: { checkoutLockUntil: "", paymentFailureReason: "" },
      },
      { returnDocument: "after" },
    );
  },

  markOrderPaymentFailed(
    orderId: ObjectId,
    reason: string,
    now: Date,
    cancelOrder: boolean,
  ) {
    const set: Record<string, unknown> = {
      paymentStatus: "failed",
      paymentFailureReason: reason,
      updatedAt: now,
    };
    if (cancelOrder) {
      set.status = "cancelled";
      set.cancelledAt = now;
    }

    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        paymentStatus: { $nin: ["paid", "refunded"] },
      },
      {
        $set: set,
        $unset: { checkoutLockUntil: "" },
      },
      { returnDocument: "after" },
    );
  },

  markOrderRefunded(
    orderId: ObjectId,
    refundAmount: number,
    now: Date,
  ) {
    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        paymentStatus: { $ne: "refunded" },
      },
      {
        $set: {
          paymentStatus: "refunded",
          refundStatus: "processed",
          refundRequested: false,
          refundAmount,
          refundedAt: now,
          updatedAt: now,
        },
        $unset: { refundFailureReason: "" },
      },
      { returnDocument: "after" },
    );
  },

  claimOrderRefund(
    orderId: ObjectId,
    input: {
      actorId: string;
      reason: string;
      refundAmount: number;
      now: Date;
    },
  ) {
    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        paymentStatus: "paid",
        refundStatus: { $nin: ["processed", "processing"] },
      },
      {
        $set: {
          refundStatus: "processing",
          refundRequested: true,
          refundRequestedAt: input.now,
          refundReason: input.reason,
          refundAmount: input.refundAmount,
          refundedBy: input.actorId,
          updatedAt: input.now,
        },
        $unset: {
          refundedAt: "",
          refundFailureReason: "",
          stripeRefundId: "",
        },
        $inc: { refundAttempt: 1 },
      },
      { returnDocument: "after" },
    );
  },

  markOrderRefundProcessing(
    orderId: ObjectId,
    input: {
      stripeRefundId: string;
      refundAmount: number;
      reason?: string;
      actorId?: string;
      requestedAt?: Date;
      now: Date;
    },
  ) {
    const set: Record<string, unknown> = {
      refundStatus: "processing",
      refundRequested: true,
      stripeRefundId: input.stripeRefundId,
      refundAmount: input.refundAmount,
      updatedAt: input.now,
    };
    if (input.reason) set.refundReason = input.reason;
    if (input.actorId) set.refundedBy = input.actorId;
    if (input.requestedAt) set.refundRequestedAt = input.requestedAt;

    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        paymentStatus: "paid",
      },
      {
        $set: set,
        $unset: { refundFailureReason: "" },
      },
      { returnDocument: "after" },
    );
  },

  finalizeOrderRefund(
    orderId: ObjectId,
    input: {
      refundAmount: number;
      stripeRefundId?: string | null;
      reason?: string;
      actorId?: string;
      now: Date;
    },
  ) {
    const set: Record<string, unknown> = {
      paymentStatus: "refunded",
      refundStatus: "processed",
      refundRequested: false,
      refundAmount: input.refundAmount,
      refundedAt: input.now,
      updatedAt: input.now,
    };
    if (input.stripeRefundId) set.stripeRefundId = input.stripeRefundId;
    if (input.reason) set.refundReason = input.reason;
    if (input.actorId) set.refundedBy = input.actorId;

    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        paymentStatus: { $in: ["paid", "refunded"] },
      },
      {
        $set: set,
        $unset: { refundFailureReason: "" },
      },
      { returnDocument: "after" },
    );
  },

  markOrderRefundFailed(
    orderId: ObjectId,
    input: {
      failureReason: string;
      stripeRefundId?: string | null;
      now: Date;
    },
  ) {
    const set: Record<string, unknown> = {
      refundStatus: "failed",
      refundRequested: false,
      refundFailureReason: input.failureReason,
      updatedAt: input.now,
    };
    if (input.stripeRefundId) set.stripeRefundId = input.stripeRefundId;

    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        paymentStatus: "paid",
        refundStatus: { $in: ["processing", "requested"] },
      },
      { $set: set },
      { returnDocument: "after" },
    );
  },

  createPendingPayment(payment: PaymentDocument) {
    return paymentsCollection().insertOne(payment);
  },

  findPaymentBySessionId(sessionId: string) {
    return paymentsCollection().findOne({ stripeSessionId: sessionId });
  },

  findPaymentByTransactionId(transactionId: string) {
    return paymentsCollection().findOne({ transactionId });
  },

  findPaymentByPaymentIntentId(paymentIntentId: string) {
    return paymentsCollection().findOne(
      {
        $or: [
          { stripePaymentIntentId: paymentIntentId },
          { transactionId: paymentIntentId },
        ],
      },
      { sort: { updatedAt: -1, createdAt: -1 } },
    );
  },

  findPaymentByRefundId(refundId: string) {
    return paymentsCollection().findOne({ stripeRefundId: refundId });
  },

  findLatestSuccessfulPaymentForOrder(orderId: ObjectId) {
    return paymentsCollection().findOne(
      {
        ...paymentOrderIdFilter(orderId),
        status: { $in: ["paid", "refunded"] },
      },
      { sort: { paidAt: -1, updatedAt: -1, createdAt: -1 } },
    );
  },

  findOrderByStripePaymentIntentId(paymentIntentId: string) {
    return ordersCollection().findOne({
      stripePaymentIntentId: paymentIntentId,
    });
  },

  findLatestPendingPaymentForOrder(orderId: ObjectId) {
    return paymentsCollection().findOne(
      {
        ...paymentOrderIdFilter(orderId),
        status: "pending",
      },
      { sort: { createdAt: -1 } },
    );
  },

  findPaidPaymentForOrder(orderId: ObjectId) {
    return paymentsCollection().findOne(
      {
        ...paymentOrderIdFilter(orderId),
        status: "paid",
      },
      { sort: { paidAt: -1, updatedAt: -1, createdAt: -1 } },
    );
  },

  async markPaymentPaid(input: {
    orderId: ObjectId;
    buyerId: string;
    sellerId: string;
    listingId: ObjectId | string | null;
    sessionId: string;
    paymentIntentId: string | null;
    transactionId: string;
    amount: number;
    currency: string;
    now: Date;
    gatewayResponse: Record<string, unknown>;
  }): Promise<PaymentDocument> {
    const update = {
      status: "paid" as const,
      transactionId: input.transactionId,
      stripeSessionId: input.sessionId,
      stripePaymentIntentId: input.paymentIntentId,
      orderId: input.orderId,
      buyerId: input.buyerId,
      sellerId: input.sellerId,
      listingId: input.listingId,
      amount: input.amount,
      currency: input.currency,
      method: "stripe",
      paidAt: input.now,
      failedAt: null,
      failureReason: null,
      gatewayResponse: input.gatewayResponse,
      updatedAt: input.now,
    };

    const bySession = await paymentsCollection().findOneAndUpdate(
      {
        stripeSessionId: input.sessionId,
        status: { $ne: "refunded" },
      },
      {
        $set: update,
        $setOnInsert: { createdAt: input.now },
      },
      { returnDocument: "after" },
    );
    if (bySession) return bySession;

    const byTransaction = await paymentsCollection().findOneAndUpdate(
      { transactionId: input.transactionId },
      {
        $set: update,
        $setOnInsert: { createdAt: input.now },
      },
      { returnDocument: "after" },
    );
    if (byTransaction) return byTransaction;

    const pending = await paymentsCollection().findOneAndUpdate(
      {
        $and: [
          paymentOrderIdFilter(input.orderId),
          { status: "pending" },
          {
            $or: [
              { stripeSessionId: input.sessionId },
              { stripeSessionId: { $exists: false } },
              { stripeSessionId: null },
              { stripeSessionId: "" },
            ],
          },
        ],
      },
      {
        $set: update,
        $setOnInsert: { createdAt: input.now },
      },
      {
        sort: { createdAt: -1 },
        returnDocument: "after",
      },
    );
    if (pending) return pending;

    const document: PaymentDocument = {
      ...update,
      createdAt: input.now,
    };

    try {
      const result = await paymentsCollection().insertOne(document);
      return { ...document, _id: result.insertedId };
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      const existing = await paymentsCollection().findOneAndUpdate(
        { transactionId: input.transactionId },
        { $set: update },
        { returnDocument: "after" },
      );
      if (existing) return existing;
      throw error;
    }
  },

  markPaymentFailedBySession(
    sessionId: string,
    reason: string,
    now: Date,
  ) {
    return paymentsCollection().findOneAndUpdate(
      {
        stripeSessionId: sessionId,
        status: { $nin: ["paid", "refunded"] },
      },
      {
        $set: {
          status: "failed",
          failureReason: reason,
          failedAt: now,
          updatedAt: now,
        },
      },
      { returnDocument: "after" },
    );
  },

  markPaymentFailedByOrder(
    orderId: ObjectId,
    reason: string,
    now: Date,
  ) {
    return paymentsCollection().findOneAndUpdate(
      {
        ...paymentOrderIdFilter(orderId),
        status: { $nin: ["paid", "refunded"] },
      },
      {
        $set: {
          status: "failed",
          failureReason: reason,
          failedAt: now,
          updatedAt: now,
        },
      },
      {
        sort: { createdAt: -1 },
        returnDocument: "after",
      },
    );
  },

  markPaymentRefundedByPaymentIntent(
    paymentIntentId: string,
    refundAmount: number,
    now: Date,
  ) {
    return paymentsCollection().findOneAndUpdate(
      {
        $or: [
          { stripePaymentIntentId: paymentIntentId },
          { transactionId: paymentIntentId },
        ],
      },
      {
        $set: {
          status: "refunded",
          refundStatus: "processed",
          refundAmount,
          refundedAt: now,
          updatedAt: now,
        },
        $unset: { refundFailureReason: "" },
      },
      {
        sort: { createdAt: -1 },
        returnDocument: "after",
      },
    );
  },

  markPaymentRefundProcessing(
    orderId: ObjectId,
    input: {
      stripeRefundId: string;
      refundAmount: number;
      reason?: string;
      actorId?: string;
      requestedAt?: Date;
      now: Date;
    },
  ) {
    const set: Record<string, unknown> = {
      refundStatus: "pending",
      stripeRefundId: input.stripeRefundId,
      refundAmount: input.refundAmount,
      updatedAt: input.now,
    };
    if (input.reason) set.refundReason = input.reason;
    if (input.actorId) set.refundedBy = input.actorId;
    if (input.requestedAt) set.refundRequestedAt = input.requestedAt;

    return paymentsCollection().updateOne(
      {
        $and: [
          paymentOrderIdFilter(orderId),
          { status: "paid" },
        ],
      },
      {
        $set: set,
        $unset: { refundFailureReason: "" },
      },
    );
  },

  finalizePaymentRefund(
    orderId: ObjectId,
    input: {
      refundAmount: number;
      stripeRefundId?: string | null;
      paymentIntentId?: string | null;
      reason?: string;
      actorId?: string;
      now: Date;
    },
  ) {
    const set: Record<string, unknown> = {
      status: "refunded",
      refundStatus: "processed",
      refundAmount: input.refundAmount,
      refundedAt: input.now,
      updatedAt: input.now,
    };
    if (input.stripeRefundId) set.stripeRefundId = input.stripeRefundId;
    if (input.reason) set.refundReason = input.reason;
    if (input.actorId) set.refundedBy = input.actorId;

    const statusOrPaymentIntent: Filter<PaymentDocument>[] = [
      { status: { $in: ["paid", "refunded"] } },
    ];
    if (input.paymentIntentId) {
      statusOrPaymentIntent.push(
        { stripePaymentIntentId: input.paymentIntentId },
        { transactionId: input.paymentIntentId },
      );
    }

    return paymentsCollection().updateMany(
      {
        $and: [
          paymentOrderIdFilter(orderId),
          {
            $or: statusOrPaymentIntent,
          },
        ],
      },
      {
        $set: set,
        $unset: { refundFailureReason: "" },
      },
    );
  },

  markPaymentRefundFailed(
    orderId: ObjectId,
    input: {
      failureReason: string;
      stripeRefundId?: string | null;
      now: Date;
    },
  ) {
    const set: Record<string, unknown> = {
      refundStatus: "failed",
      refundFailureReason: input.failureReason,
      updatedAt: input.now,
    };
    if (input.stripeRefundId) set.stripeRefundId = input.stripeRefundId;

    return paymentsCollection().updateMany(
      {
        $and: [
          paymentOrderIdFilter(orderId),
          {
            status: "paid",
            refundStatus: { $ne: "processed" },
          },
        ],
      },
      { $set: set },
    );
  },

  async claimWebhookEvent(
    eventId: string,
    type: string,
    now: Date,
  ): Promise<{ claimed: boolean; duplicate: boolean }> {
    try {
      await webhookEventsCollection().insertOne({
        _id: eventId,
        type,
        status: "processing",
        attempts: 1,
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
        processedAt: null,
      });
      return { claimed: true, duplicate: false };
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }

    const existing = await webhookEventsCollection().findOne({
      _id: eventId,
    });
    if (!existing || existing.status === "completed") {
      return { claimed: false, duplicate: true };
    }

    const staleBefore = new Date(now.getTime() - WEBHOOK_PROCESSING_STALE_MS);
    const claimed = await webhookEventsCollection().findOneAndUpdate(
      {
        _id: eventId,
        $or: [
          { status: "failed" },
          { status: "processing", updatedAt: { $lt: staleBefore } },
        ],
      },
      {
        $set: {
          type,
          status: "processing",
          errorMessage: null,
          updatedAt: now,
          processedAt: null,
        },
        $inc: { attempts: 1 },
      },
      { returnDocument: "after" },
    );

    if (!claimed) {
      return { claimed: false, duplicate: true };
    }

    return { claimed: true, duplicate: false };
  },

  completeWebhookEvent(eventId: string, now: Date) {
    return webhookEventsCollection().updateOne(
      { _id: eventId },
      {
        $set: {
          status: "completed",
          errorMessage: null,
          processedAt: now,
          updatedAt: now,
        },
      },
    );
  },

  failWebhookEvent(eventId: string, errorMessage: string, now: Date) {
    return webhookEventsCollection().updateOne(
      { _id: eventId },
      {
        $set: {
          status: "failed",
          errorMessage: errorMessage.slice(0, 1000),
          updatedAt: now,
        },
      },
    );
  },
};

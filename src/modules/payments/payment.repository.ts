import { ObjectId, type ClientSession, type Document, type Filter } from "mongodb";
import { db } from "../../config/database.js";
import type {
  BuyerPaymentJoinedDocument,
  NewPaymentOrder,
  PaymentDocument,
  PaymentListingDocument,
  PaymentOrderDocument,
  PaymentRefundDocument,
  PaymentStatus,
  PaymentUserDocument,
  StripeWebhookEventDocument,
} from "./payment.types.js";

const ordersCollection = () =>
  db.collection<PaymentOrderDocument>("orders");
const listingsCollection = () =>
  db.collection<PaymentListingDocument>("listings");
const usersCollection = () =>
  db.collection<PaymentUserDocument>("user");
const paymentsCollection = () =>
  db.collection<PaymentDocument>("payments");
const refundsCollection = () =>
  db.collection<PaymentRefundDocument>("refunds");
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

function sessionOptions(
  session?: ClientSession,
): { session: ClientSession } | undefined {
  return session ? { session } : undefined;
}

function withSession<T extends object>(
  options: T,
  session?: ClientSession,
): T & { session?: ClientSession } {
  return session ? { ...options, session } : options;
}

function orderIdFilter(orderId: ObjectId): Filter<PaymentOrderDocument> {
  return {
    $or: [{ _id: orderId }],
  };
}

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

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

function paymentUserFilter(
  field: "buyerId" | "sellerId",
  userId: string,
): Filter<PaymentDocument> {
  const values: Array<string | ObjectId> = [userId];
  if (OBJECT_ID_PATTERN.test(userId)) {
    values.push(new ObjectId(userId));
  }
  return { [field]: { $in: values } } as Filter<PaymentDocument>;
}

export interface PaymentHistoryFilter {
  orderId?: ObjectId;
  buyerId?: string;
  sellerId?: string;
  status?: PaymentStatus;
  dateFrom?: Date;
  dateTo?: Date;
  skip: number;
  limit: number;
  sort: "newest" | "oldest";
}

export interface BuyerPaymentHistoryLookupFilter {
  buyerId: string;
  status?: PaymentStatus;
  search?: string;
  skip: number;
  limit: number;
  sort: "newest" | "oldest";
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPaymentHistoryFilter(
  query: PaymentHistoryFilter,
): Filter<PaymentDocument> {
  const clauses: Filter<PaymentDocument>[] = [];

  if (query.orderId) clauses.push(paymentOrderIdFilter(query.orderId));
  if (query.buyerId) clauses.push(paymentUserFilter("buyerId", query.buyerId));
  if (query.sellerId) clauses.push(paymentUserFilter("sellerId", query.sellerId));
  if (query.status) clauses.push({ status: query.status });
  if (query.dateFrom || query.dateTo) {
    const createdAt: Record<string, Date> = {};
    if (query.dateFrom) createdAt.$gte = query.dateFrom;
    if (query.dateTo) createdAt.$lte = query.dateTo;
    clauses.push({ createdAt });
  }

  if (clauses.length === 0) return {};
  if (clauses.length === 1) return clauses[0];
  return { $and: clauses };
}

const WEBHOOK_PROCESSING_STALE_MS = 5 * 60 * 1000;
// Stripe Checkout sessions are created with a 31 minute expiry. Keep the
// listing reservation slightly longer so a stale reservation can never be
// taken over while the original checkout session is still payable.
const LISTING_RESERVATION_TTL_MS = 36 * 60 * 1000;

let paymentIndexesPromise: Promise<void> | null = null;

export function ensurePaymentIndexes(): Promise<void> {
  if (!paymentIndexesPromise) {
    paymentIndexesPromise = (async () => {
      // Migrate the legacy non-unique session index before creating the
      // unique partial index. Missing-index errors are safe to ignore.
      await paymentsCollection()
        .dropIndex("idx_payment_stripe_session_id")
        .catch(() => undefined);
      await paymentsCollection()
        .dropIndex("idx_payment_stripe_payment_intent_id")
        .catch(() => undefined);

      await Promise.all([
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
        {
          name: "uniq_payment_stripe_session_id",
          unique: true,
          partialFilterExpression: {
            stripeSessionId: { $type: "string" },
          },
        },
      ),
      paymentsCollection().createIndex(
        { orderId: 1, createdAt: -1 },
        { name: "idx_payment_order_created" },
      ),
      paymentsCollection().createIndex(
        { orderId: 1 },
        {
          name: "uniq_payment_successful_order",
          unique: true,
          partialFilterExpression: {
            status: { $in: ["paid", "refunded"] },
          },
        },
      ),
      paymentsCollection().createIndex(
        { buyerId: 1, createdAt: -1 },
        { name: "idx_payment_buyer_created" },
      ),
      paymentsCollection().createIndex(
        { sellerId: 1, createdAt: -1 },
        { name: "idx_payment_seller_created" },
      ),
      paymentsCollection().createIndex(
        { status: 1, createdAt: -1 },
        { name: "idx_payment_status_created" },
      ),
      paymentsCollection().createIndex(
        { stripePaymentIntentId: 1 },
        {
          name: "uniq_payment_stripe_payment_intent_id",
          unique: true,
          partialFilterExpression: {
            stripePaymentIntentId: { $type: "string" },
          },
        },
      ),
      paymentsCollection().createIndex(
        { stripeRefundId: 1 },
        { name: "idx_payment_stripe_refund_id" },
      ),
      refundsCollection().createIndex(
        { stripeRefundId: 1 },
        {
          name: "uniq_refund_stripe_refund_id",
          unique: true,
          partialFilterExpression: {
            stripeRefundId: { $type: "string" },
          },
        },
      ),
      refundsCollection().createIndex(
        { idempotencyKey: 1 },
        { name: "uniq_refund_idempotency_key", unique: true },
      ),
      refundsCollection().createIndex(
        { orderId: 1, createdAt: -1 },
        { name: "idx_refund_order_created" },
      ),
      refundsCollection().createIndex(
        { orderId: 1 },
        {
          name: "uniq_refund_active_order",
          unique: true,
          partialFilterExpression: { active: true },
        },
      ),
      ]);
    })()
      .then(() => undefined)
      .catch((error) => {
        paymentIndexesPromise = null;
        console.error("Unable to ensure payment indexes", error);
        // Fail closed: payment uniqueness indexes are a security invariant.
        throw error;
      });
  }

  return paymentIndexesPromise;
}

export const paymentRepository = {
  findOrderById(orderId: ObjectId, session?: ClientSession) {
    return ordersCollection().findOne(
      { _id: orderId },
      sessionOptions(session),
    );
  },

  findListingById(listingId: ObjectId, session?: ClientSession) {
    return listingsCollection().findOne(
      { _id: listingId },
      sessionOptions(session),
    );
  },

  findUserById(userId: string | ObjectId, session?: ClientSession) {
    const candidates: Array<string | ObjectId> = [userId];
    if (typeof userId === "string") {
      if (OBJECT_ID_PATTERN.test(userId)) candidates.push(new ObjectId(userId));
    } else {
      candidates.push(userId.toHexString());
    }

    return usersCollection().findOne(
      { _id: { $in: candidates } } as Filter<PaymentUserDocument>,
      sessionOptions(session),
    );
  },

  reserveListing(
    listingId: ObjectId,
    buyerId: string,
    now: Date,
    session?: ClientSession,
  ) {
    const staleBefore = new Date(
      now.getTime() - LISTING_RESERVATION_TTL_MS,
    );
    return listingsCollection().findOneAndUpdate(
      {
        _id: listingId,
        isDeleted: { $ne: true },
        $or: [
          { status: { $in: ["approved", "active"] } },
          {
            status: "reserved",
            reservedAt: { $exists: true, $lt: staleBefore },
          },
        ],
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
    session?: ClientSession,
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
      sessionOptions(session),
    );
  },

  markListingSold(
    listingId: ObjectId,
    buyerId: string,
    now: Date,
    session?: ClientSession,
  ) {
    // Atomically claim the single sale of a listing. Only the buyer holding
    // the fresh reservation (or a legacy unreserved listing) can complete it.
    return listingsCollection().updateOne(
      {
        _id: listingId,
        isDeleted: { $ne: true },
        $or: [
          { status: { $in: ["approved", "active"] } },
          { status: "reserved", reservedBy: buyerId },
        ],
      },
      {
        $set: { status: "sold", updatedAt: now },
        $unset: { reservedAt: "", reservedBy: "" },
      },
      sessionOptions(session),
    );
  },

  revertListingSale(
    listingId: ObjectId,
    soldAt: Date,
    now: Date,
    session?: ClientSession,
  ) {
    return listingsCollection().updateOne(
      {
        _id: listingId,
        status: "sold",
        updatedAt: soldAt,
      },
      {
        $set: { status: "approved", updatedAt: now },
      },
      sessionOptions(session),
    );
  },

  findReusableOrderForBuyerAndListing(
    buyerId: string,
    listingId: ObjectId,
    session?: ClientSession,
  ) {
    const buyerValues: Array<string | ObjectId> = [buyerId];
    if (OBJECT_ID_PATTERN.test(buyerId)) {
      buyerValues.push(new ObjectId(buyerId));
    }
    return ordersCollection().findOne(
      {
        buyerId: { $in: buyerValues },
        listingId: { $in: [listingId, listingId.toHexString()] },
        status: { $nin: ["cancelled", "completed", "delivered"] },
        orderStatus: { $nin: ["cancelled", "completed", "delivered"] },
        paymentStatus: { $in: ["unpaid", "pending", "failed"] },
      },
      withSession({ sort: { createdAt: -1, _id: -1 } }, session),
    );
  },

  async createOrder(
    order: NewPaymentOrder,
    session?: ClientSession,
  ): Promise<ObjectId> {
    const result = await ordersCollection().insertOne(
      order as PaymentOrderDocument,
      sessionOptions(session),
    );
    return result.insertedId;
  },

  updateOrderShippingAddress(
    orderId: ObjectId,
    shippingAddress: string,
    now: Date,
    session?: ClientSession,
  ) {
    return ordersCollection().updateOne(
      { _id: orderId },
      { $set: { shippingAddress, updatedAt: now } },
      sessionOptions(session),
    );
  },

  markNewOrderFailed(
    orderId: ObjectId,
    now: Date,
    session?: ClientSession,
  ) {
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
      sessionOptions(session),
    );
  },

  acquireCheckoutLock(
    orderId: ObjectId,
    buyerId: string,
    lockUntil: Date,
    now: Date,
    session?: ClientSession,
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

  releaseCheckoutLock(orderId: ObjectId, session?: ClientSession) {
    return ordersCollection().updateOne(
      { _id: orderId },
      { $unset: { checkoutLockUntil: "" } },
      sessionOptions(session),
    );
  },

  attachCheckoutSession(
    orderId: ObjectId,
    sessionId: string,
    now: Date,
    session?: ClientSession,
  ) {
    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        paymentStatus: { $nin: ["paid", "refunded"] },
      },
      {
        $set: {
          stripeSessionId: sessionId,
          paymentStatus: "pending",
          updatedAt: now,
        },
        $unset: { checkoutLockUntil: "", paymentFailureReason: "" },
      },
      withSession({ returnDocument: "after" }, session),
    );
  },

  markOrderPaid(
    orderId: ObjectId,
    sessionId: string,
    paymentIntentId: string | null,
    now: Date,
    session?: ClientSession,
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
      withSession({ returnDocument: "after" }, session),
    );
  },

  markOrderPaymentFailed(
    orderId: ObjectId,
    reason: string,
    now: Date,
    cancelOrder: boolean,
    session?: ClientSession,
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
      withSession({ returnDocument: "after" }, session),
    );
  },

  markOrderRefunded(
    orderId: ObjectId,
    refundAmount: number,
    now: Date,
    session?: ClientSession,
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
      withSession({ returnDocument: "after" }, session),
    );
  },

  claimOrderRefund(
    orderId: ObjectId,
    input: {
      actorId: string;
      reason: string;
      /** Cumulative amount including the newly requested refund. */
      refundAmount: number;
      now: Date;
    },
    session?: ClientSession,
  ) {
    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        paymentStatus: "paid",
        refundStatus: { $nin: ["processing", "pending"] },
        $expr: {
          $lt: [
            { $ifNull: ["$refundAmount", 0] },
            { $ifNull: ["$amount", 0] },
          ],
        },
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
          refundFailureReason: "",
        },
        $inc: { refundAttempt: 1 },
      },
      withSession({ returnDocument: "after" }, session),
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
    session?: ClientSession,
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
      withSession({ returnDocument: "after" }, session),
    );
  },

  finalizeOrderRefund(
    orderId: ObjectId,
    input: {
      refundAmount: number;
      fullRefund: boolean;
      stripeRefundId?: string | null;
      reason?: string;
      actorId?: string;
      now: Date;
    },
    session?: ClientSession,
  ) {
    const set: Record<string, unknown> = {
      paymentStatus: input.fullRefund ? "refunded" : "paid",
      refundStatus: input.fullRefund ? "processed" : "partial",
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
      withSession({ returnDocument: "after" }, session),
    );
  },

  markOrderRefundFailed(
    orderId: ObjectId,
    input: {
      failureReason: string;
      refundAmount?: number;
      stripeRefundId?: string | null;
      now: Date;
    },
    session?: ClientSession,
  ) {
    const set: Record<string, unknown> = {
      refundStatus: "failed",
      refundRequested: false,
      refundFailureReason: input.failureReason,
      updatedAt: input.now,
    };
    if (input.refundAmount !== undefined) {
      set.refundAmount = input.refundAmount;
    }
    if (input.stripeRefundId) set.stripeRefundId = input.stripeRefundId;

    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        paymentStatus: "paid",
        refundStatus: {
          $in: ["processing", "pending", "requested", "partial"],
        },
      },
      { $set: set },
      withSession({ returnDocument: "after" }, session),
    );
  },

  createPayment(payment: PaymentDocument, session?: ClientSession) {
    return paymentsCollection().insertOne(payment, sessionOptions(session));
  },

  findPaymentById(paymentId: ObjectId, session?: ClientSession) {
    return paymentsCollection().findOne(
      { _id: paymentId },
      sessionOptions(session),
    );
  },

  findPaymentBySessionId(sessionId: string, session?: ClientSession) {
    return paymentsCollection().findOne(
      { stripeSessionId: sessionId },
      sessionOptions(session),
    );
  },

  findPaymentByTransactionId(
    transactionId: string,
    session?: ClientSession,
  ) {
    return paymentsCollection().findOne(
      { transactionId },
      sessionOptions(session),
    );
  },

  findPaymentsByOrderId(
    orderId: ObjectId,
    limit = 100,
    session?: ClientSession,
  ) {
    return paymentsCollection()
      .find(paymentOrderIdFilter(orderId), sessionOptions(session))
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .toArray();
  },

  async findPaymentHistory(
    query: PaymentHistoryFilter,
  ): Promise<{ items: PaymentDocument[]; total: number }> {
    const filter = buildPaymentHistoryFilter(query);
    const sort: Record<string, 1 | -1> =
      query.sort === "oldest"
        ? { createdAt: 1, _id: 1 }
        : { createdAt: -1, _id: -1 };

    const [items, total] = await Promise.all([
      paymentsCollection()
        .find(filter)
        .sort(sort)
        .skip(query.skip)
        .limit(query.limit)
        .toArray(),
      paymentsCollection().countDocuments(filter),
    ]);

    return { items, total };
  },

  findBuyerPaymentById(paymentId: ObjectId, buyerId: string) {
    return paymentsCollection().findOne({
      $and: [
        { _id: paymentId },
        paymentUserFilter("buyerId", buyerId),
      ],
    } as Filter<PaymentDocument>);
  },

  async findBuyerPaymentHistory(
    query: BuyerPaymentHistoryLookupFilter,
  ): Promise<{ items: BuyerPaymentJoinedDocument[]; total: number }> {
    const matchClauses: Filter<PaymentDocument>[] = [
      paymentUserFilter("buyerId", query.buyerId),
    ];
    if (query.status) {
      matchClauses.push({ status: query.status });
    }

    const pipeline: Document[] = [
      {
        $match:
          matchClauses.length === 1
            ? matchClauses[0]
            : { $and: matchClauses },
      },
      {
        $addFields: {
          _orderRef: {
            $convert: {
              input: "$orderId",
              to: "objectId",
              onError: null,
              onNull: null,
            },
          },
          _orderIdString: {
            $convert: {
              input: "$orderId",
              to: "string",
              onError: "",
              onNull: "",
            },
          },
        },
      },
      {
        $lookup: {
          from: "orders",
          localField: "_orderRef",
          foreignField: "_id",
          as: "order",
        },
      },
      {
        $unwind: {
          path: "$order",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $addFields: {
          _listingRef: {
            $convert: {
              input: "$order.listingId",
              to: "objectId",
              onError: null,
              onNull: null,
            },
          },
        },
      },
      {
        $lookup: {
          from: "listings",
          localField: "_listingRef",
          foreignField: "_id",
          as: "listing",
        },
      },
      {
        $unwind: {
          path: "$listing",
          preserveNullAndEmptyArrays: true,
        },
      },
    ];

    const search = query.search?.trim();
    if (search) {
      const regex = { $regex: escapeRegex(search), $options: "i" };
      pipeline.push({
        $match: {
          $or: [
            { transactionId: regex },
            { _orderIdString: regex },
            { "order.orderNumber": regex },
            { "order.listingSnapshot.title": regex },
            { "listing.title": regex },
            { paymentMethod: regex },
            { method: regex },
          ],
        },
      });
    }

    pipeline.push(
      {
        $sort:
          query.sort === "oldest"
            ? { createdAt: 1, _id: 1 }
            : { createdAt: -1, _id: -1 },
      },
      {
        $facet: {
          items: [
            { $skip: query.skip },
            { $limit: query.limit },
            {
              $project: {
                _orderRef: 0,
                _orderIdString: 0,
                _listingRef: 0,
              },
            },
          ],
          meta: [{ $count: "total" }],
        },
      },
    );

    const [result] = await paymentsCollection()
      .aggregate<{
        items: BuyerPaymentJoinedDocument[];
        meta: Array<{ total: number }>;
      }>(pipeline)
      .toArray();

    return {
      items: result?.items ?? [],
      total: result?.meta?.[0]?.total ?? 0,
    };
  },

  findPaymentByPaymentIntentId(
    paymentIntentId: string,
    session?: ClientSession,
  ) {
    return paymentsCollection().findOne(
      {
        $or: [
          { stripePaymentIntentId: paymentIntentId },
          { transactionId: paymentIntentId },
        ],
      },
      withSession({ sort: { updatedAt: -1, createdAt: -1 } }, session),
    );
  },

  findPaymentByRefundId(refundId: string, session?: ClientSession) {
    return paymentsCollection().findOne(
      { stripeRefundId: refundId },
      sessionOptions(session),
    );
  },

  createRefundHistory(refund: PaymentRefundDocument, session?: ClientSession) {
    return refundsCollection().insertOne(refund, sessionOptions(session));
  },

  findRefundHistoryByStripeRefundId(
    stripeRefundId: string,
    session?: ClientSession,
  ) {
    return refundsCollection().findOne(
      { stripeRefundId },
      sessionOptions(session),
    );
  },

  findRefundHistoryByIdempotencyKey(
    idempotencyKey: string,
    session?: ClientSession,
  ) {
    return refundsCollection().findOne(
      { idempotencyKey },
      sessionOptions(session),
    );
  },

  findActiveRefundHistoryForOrder(
    orderId: ObjectId,
    session?: ClientSession,
  ) {
    return refundsCollection().findOne(
      { orderId, active: true },
      sessionOptions(session),
    );
  },

  findRefundHistoryByOrderId(orderId: ObjectId, session?: ClientSession) {
    return refundsCollection()
      .find({ orderId }, sessionOptions(session))
      .sort({ createdAt: -1, _id: -1 })
      .toArray();
  },

  updateRefundHistoryByStripeRefundId(
    stripeRefundId: string,
    update: Partial<PaymentRefundDocument>,
    session?: ClientSession,
  ) {
    return refundsCollection().updateOne(
      { stripeRefundId },
      { $set: update },
      sessionOptions(session),
    );
  },

  updateRefundHistoryById(
    refundId: ObjectId,
    update: Partial<PaymentRefundDocument>,
    session?: ClientSession,
  ) {
    return refundsCollection().updateOne(
      { _id: refundId },
      { $set: update },
      sessionOptions(session),
    );
  },

  findLatestSuccessfulPaymentForOrder(
    orderId: ObjectId,
    session?: ClientSession,
  ) {
    return paymentsCollection().findOne(
      {
        ...paymentOrderIdFilter(orderId),
        status: { $in: ["paid", "refunded"] },
      },
      withSession(
        { sort: { paidAt: -1, updatedAt: -1, createdAt: -1 } },
        session,
      ),
    );
  },

  findOrderByStripeSessionId(
    sessionId: string,
    session?: ClientSession,
  ) {
    return ordersCollection().findOne(
      { stripeSessionId: sessionId },
      sessionOptions(session),
    );
  },

  findOrderByStripePaymentIntentId(
    paymentIntentId: string,
    session?: ClientSession,
  ) {
    return ordersCollection().findOne(
      {
        stripePaymentIntentId: paymentIntentId,
      },
      sessionOptions(session),
    );
  },

  findLatestPendingPaymentForOrder(
    orderId: ObjectId,
    session?: ClientSession,
  ) {
    return paymentsCollection().findOne(
      {
        ...paymentOrderIdFilter(orderId),
        status: "pending",
      },
      withSession({ sort: { createdAt: -1 } }, session),
    );
  },

  findPaidPaymentForOrder(orderId: ObjectId, session?: ClientSession) {
    return paymentsCollection().findOne(
      {
        ...paymentOrderIdFilter(orderId),
        status: "paid",
      },
      withSession(
        { sort: { paidAt: -1, updatedAt: -1, createdAt: -1 } },
        session,
      ),
    );
  },

  findPaidOrderForListing(
    listingId: ObjectId,
    excludeOrderId: ObjectId,
    session?: ClientSession,
  ) {
    return ordersCollection().findOne(
      {
        _id: { $ne: excludeOrderId },
        listingId: { $in: [listingId, listingId.toHexString()] },
        paymentStatus: { $in: ["paid", "refunded"] },
        status: { $nin: ["cancelled"] },
      },
      sessionOptions(session),
    );
  },

  async markPaymentPaid(
    input: {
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
    },
    session?: ClientSession,
  ): Promise<PaymentDocument> {
    const update = {
      status: "paid" as const,
      stripeSessionId: input.sessionId,
      stripePaymentIntentId: input.paymentIntentId,
      orderId: input.orderId,
      buyerId: input.buyerId,
      sellerId: input.sellerId,
      listingId: input.listingId,
      amount: input.amount,
      currency: input.currency,
      paymentMethod: "stripe",
      refundAmount: 0,
      paidAt: input.now,
      failedAt: null,
      failureReason: null,
      gatewayResponse: input.gatewayResponse,
      updatedAt: input.now,
    };
    const insertDefaults = {
      createdAt: input.now,
      transactionId: input.transactionId,
    };

    const bySession = await paymentsCollection().findOneAndUpdate(
      {
        stripeSessionId: input.sessionId,
        status: { $ne: "refunded" },
      },
      {
        $set: update,
        $setOnInsert: insertDefaults,
      },
      withSession({ returnDocument: "after" }, session),
    );
    if (bySession) return bySession;

    const identityFilters: Filter<PaymentDocument>[] = [];
    if (input.paymentIntentId) {
      identityFilters.push(
        { stripePaymentIntentId: input.paymentIntentId },
        { transactionId: input.paymentIntentId },
      );
    }
    if (identityFilters.length > 0) {
      const byTransaction = await paymentsCollection().findOneAndUpdate(
        {
          $or: identityFilters,
          status: { $ne: "refunded" },
        },
        {
          $set: update,
          $setOnInsert: insertDefaults,
        },
        withSession({ returnDocument: "after" }, session),
      );
      if (byTransaction) return byTransaction;
    }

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
        $setOnInsert: insertDefaults,
      },
      withSession(
        {
          sort: { createdAt: -1 },
          returnDocument: "after",
        },
        session,
      ),
    );
    if (pending) return pending;

    const document: PaymentDocument = {
      ...update,
      transactionId: input.transactionId,
      createdAt: input.now,
    };

    try {
      const result = await paymentsCollection().insertOne(
        document,
        sessionOptions(session),
      );
      return { ...document, _id: result.insertedId };
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;

      const identityMatch: Filter<PaymentDocument>[] = [
        { stripeSessionId: input.sessionId },
      ];
      if (input.paymentIntentId) {
        identityMatch.push(
          { stripePaymentIntentId: input.paymentIntentId },
          { transactionId: input.paymentIntentId },
        );
      }

      const existing = await paymentsCollection().findOne(
        {
          $or: identityMatch,
          status: { $ne: "refunded" },
        },
        sessionOptions(session),
      );
      if (!existing?._id) throw error;

      // Never let a duplicate Stripe identity overwrite a payment belonging
      // to a different order.
      const existingOrderId =
        existing.orderId instanceof ObjectId
          ? existing.orderId.toHexString()
          : String(existing.orderId ?? "");
      if (existingOrderId !== input.orderId.toHexString()) {
        throw error;
      }

      // A concurrent request won the race. Re-apply the paid state to the
      // same payment identity and return it; the unique order index keeps
      // any other payment attempt from becoming a second success.
      const updated = await paymentsCollection().findOneAndUpdate(
        { _id: existing._id, status: { $ne: "refunded" } },
        { $set: update },
        withSession({ returnDocument: "after" }, session),
      );
      if (updated) return updated;
      throw error;
    }
  },

  markPaymentFailedBySession(
    sessionId: string,
    reason: string,
    now: Date,
    session?: ClientSession,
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
      withSession({ returnDocument: "after" }, session),
    );
  },

  markPaymentFailedByOrder(
    orderId: ObjectId,
    reason: string,
    now: Date,
    session?: ClientSession,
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
      withSession(
        {
          sort: { createdAt: -1 },
          returnDocument: "after",
        },
        session,
      ),
    );
  },

  markPaymentRefundedByPaymentIntent(
    paymentIntentId: string,
    refundAmount: number,
    now: Date,
    session?: ClientSession,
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
      withSession(
        {
          sort: { createdAt: -1 },
          returnDocument: "after",
        },
        session,
      ),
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
    session?: ClientSession,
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
      sessionOptions(session),
    );
  },

  finalizePaymentRefund(
    orderId: ObjectId,
    input: {
      refundAmount: number;
      fullRefund: boolean;
      stripeRefundId?: string | null;
      paymentIntentId?: string | null;
      reason?: string;
      actorId?: string;
      now: Date;
    },
    session?: ClientSession,
  ) {
    const set: Record<string, unknown> = {
      status: input.fullRefund ? "refunded" : "paid",
      refundStatus: input.fullRefund ? "processed" : "partial",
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
      sessionOptions(session),
    );
  },

  markPaymentRefundFailed(
    orderId: ObjectId,
    input: {
      failureReason: string;
      refundAmount?: number;
      stripeRefundId?: string | null;
      now: Date;
    },
    session?: ClientSession,
  ) {
    const set: Record<string, unknown> = {
      refundStatus: "failed",
      refundFailureReason: input.failureReason,
      updatedAt: input.now,
    };
    if (input.refundAmount !== undefined) {
      set.refundAmount = input.refundAmount;
    }
    if (input.stripeRefundId) set.stripeRefundId = input.stripeRefundId;

    return paymentsCollection().updateMany(
      {
        $and: [
          paymentOrderIdFilter(orderId),
          {
            status: "paid",
            refundStatus: { $nin: ["processed"] },
          },
        ],
      },
      { $set: set },
      sessionOptions(session),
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

  completeWebhookEvent(
    eventId: string,
    now: Date,
    session?: ClientSession,
  ) {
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
      sessionOptions(session),
    );
  },

  failWebhookEvent(eventId: string, errorMessage: string, now: Date) {
    return webhookEventsCollection().updateOne(
      { _id: eventId, status: "processing" },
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

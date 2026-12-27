import { ObjectId, type ClientSession } from "mongodb";
import type Stripe from "stripe";
import { env } from "../../config/env.js";
import { stripe } from "../../config/stripe.js";
import { PaymentError } from "./payment.errors.js";
import { generateTransactionId } from "./payment.records.service.js";
import { runPaymentTransaction } from "./payment.transaction.js";
import {
  ensurePaymentIndexes,
  paymentRepository,
} from "./payment.repository.js";
import {
  handleChargeRefundedWebhook,
  handleStripeRefundWebhook,
} from "./payment.refund.service.js";
import type {
  BuyerPaymentDetail,
  BuyerPaymentHistoryItem,
  BuyerPaymentHistoryQuery,
  BuyerPaymentHistoryResult,
  BuyerPaymentProduct,
  CheckoutOrderProduct,
  CheckoutOrderSeller,
  CheckoutOrderSummary,
  CheckoutSessionResult,
  CreateCheckoutInput,
  NewPaymentOrder,
  PaymentDocument,
  OrderPaymentListResult,
  PaymentListingDocument,
  PaymentOrderDocument,
  PaymentRecordListResult,
  PaymentRecordView,
  PaymentResultStatus,
  PaymentStatus,
  PaymentStatusQuery,
  PaymentStatusResult,
  PaymentUserDocument,
  PaymentWebhookResult,
} from "./payment.types.js";
import {
  buyerPaymentHistoryQuerySchema,
  myPaymentsQuerySchema,
  type CreateListingOrderInput,
} from "./payment.validation.js";

export { PaymentError } from "./payment.errors.js";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const CHECKOUT_LOCK_MS = 60_000;
const CHECKOUT_SESSION_TTL_SECONDS = 31 * 60;

type AuthenticatedRole = "admin" | "user" | "seller";

interface AuthenticatedUser {
  id: string;
  email: string;
  role: AuthenticatedRole;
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

function buildListingSnapshot(
  listing: PaymentListingDocument,
  amount: number,
): NewPaymentOrder["listingSnapshot"] {
  const images = Array.isArray(listing.images)
    ? listing.images.filter(
        (image): image is string =>
          typeof image === "string" && image.trim().length > 0,
      )
    : [];

  return {
    title: normalizeText(listing.title),
    image: images[0] ?? null,
    price: amount,
    categoryId: normalizeText(listing.categoryId),
    condition: normalizeText(listing.condition),
    location: normalizeText(listing.location),
  };
}

function isListingPayableForUser(
  listing: PaymentListingDocument | null,
  userId: string,
): boolean {
  if (!listing || listing.isDeleted) return false;
  const status = normalizeText(listing.status).toLowerCase();
  if (status === "reserved") {
    return normalizeId(listing.reservedBy) === userId;
  }
  return status === "approved" || status === "active";
}

function assertListingPayable(
  listing: PaymentListingDocument | null,
  userId: string,
) {
  if (!isListingPayableForUser(listing, userId)) {
    throw new PaymentError(409, "Listing is no longer available");
  }
}

async function assertOrderListingPayable(
  order: PaymentOrderDocument,
  buyerId: string,
  dbSession?: ClientSession,
): Promise<PaymentListingDocument> {
  const listingId = toObjectIdOrNull(order.listingId);
  if (!listingId) {
    throw new PaymentError(
      409,
      "This order's listing is invalid and cannot be paid",
    );
  }
  const listing = await paymentRepository.findListingById(listingId, dbSession);
  assertListingPayable(listing, buyerId);
  return listing as PaymentListingDocument;
}

function getUserImage(user: PaymentUserDocument | null): string | null {
  if (!user) return null;
  return (
    normalizeText(user.image) || normalizeText(user.profileImage) || null
  );
}

function getUserLocation(user: PaymentUserDocument | null): string {
  if (!user) return "";
  const address = user.address;
  if (typeof address === "string") return address.trim();
  if (address && typeof address === "object" && !Array.isArray(address)) {
    if (normalizeText(address.fullAddress)) {
      return normalizeText(address.fullAddress);
    }
    return [address.area, address.district, address.division]
      .map((part) => (typeof part === "string" ? part.trim() : ""))
      .filter(Boolean)
      .join(", ");
  }
  return "";
}

function getCheckoutProduct(
  order: PaymentOrderDocument,
  listing: PaymentListingDocument | null,
): CheckoutOrderProduct {
  const snapshot = order.listingSnapshot;
  const images = Array.isArray(listing?.images)
    ? listing.images.filter(
        (image): image is string =>
          typeof image === "string" && image.trim().length > 0,
      )
    : [];
  const listingId = toObjectIdOrNull(order.listingId);
  const snapshotPrice = Number(snapshot?.price);
  const listingPrice = Number(listing?.price);
  const quantityRaw = Number(order.quantity);

  return {
    listingId: listingId
      ? listingId.toHexString()
      : normalizeText(order.listingId) || null,
    title:
      normalizeText(snapshot?.title) ||
      normalizeText(listing?.title) ||
      "Listing unavailable",
    description: normalizeText(listing?.description),
    image: normalizeText(snapshot?.image) || images[0] || null,
    price:
      Number.isFinite(snapshotPrice) && snapshotPrice > 0
        ? snapshotPrice
        : Number.isFinite(listingPrice) && listingPrice > 0
          ? listingPrice
          : 0,
    condition:
      normalizeText(snapshot?.condition) ||
      normalizeText(listing?.condition),
    categoryId:
      normalizeText(snapshot?.categoryId) ||
      normalizeText(listing?.categoryId),
    location:
      normalizeText(snapshot?.location) ||
      normalizeText(listing?.location),
    quantity:
      Number.isFinite(quantityRaw) && quantityRaw > 0
        ? Math.max(1, Math.trunc(quantityRaw))
        : 1,
  };
}

function getCheckoutSeller(
  order: PaymentOrderDocument,
  seller: PaymentUserDocument | null,
): CheckoutOrderSeller {
  const sellerId = toLookupId(order.sellerId);
  return {
    id: sellerId ? normalizeId(sellerId) : "",
    name:
      normalizeText(seller?.name) ||
      normalizeText(seller?.email) ||
      "Bechedaw seller",
    image: getUserImage(seller),
    phone: normalizeText(seller?.phone) || null,
    location: getUserLocation(seller),
    isVerified:
      normalizeText(seller?.sellerStatus).toLowerCase() === "approved" ||
      seller?.isVerified === true,
  };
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

function toIsoDate(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toPaymentResultStatus(value: unknown): PaymentResultStatus {
  const status = normalizeText(value).toLowerCase();
  if (
    status === "paid" ||
    status === "pending" ||
    status === "failed" ||
    status === "refunded" ||
    status === "unpaid"
  ) {
    return status;
  }
  return "pending";
}

function toPaymentStatus(value: unknown): PaymentStatus {
  const status = normalizeText(value).toLowerCase();
  if (
    status === "paid" ||
    status === "pending" ||
    status === "failed" ||
    status === "refunded"
  ) {
    return status;
  }
  return "pending";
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

const PAYABLE_ORDER_PAYMENT_STATUSES = new Set([
  "unpaid",
  "pending",
  "failed",
]);

function validateUnpaidPaymentStatus(order: PaymentOrderDocument) {
  const paymentStatus = getEffectivePaymentStatus(order);
  if (paymentStatus === "paid") {
    throw new PaymentError(409, "This order has already been paid");
  }
  if (paymentStatus === "refunded") {
    throw new PaymentError(409, "This order has already been refunded");
  }
  if (!PAYABLE_ORDER_PAYMENT_STATUSES.has(paymentStatus)) {
    throw new PaymentError(
      409,
      "This order is not eligible for payment in its current state",
    );
  }
}

function validateOrderForOrderCheckout(order: PaymentOrderDocument) {
  validateOrderPayable(order);
  validateUnpaidPaymentStatus(order);
}

async function assertNoSuccessfulPayment(
  orderId: ObjectId,
  dbSession?: ClientSession,
) {
  const existing = await paymentRepository.findLatestSuccessfulPaymentForOrder(
    orderId,
    dbSession,
  );
  if (!existing) return;
  if (existing.status === "refunded") {
    throw new PaymentError(409, "This order has already been refunded");
  }
  throw new PaymentError(409, "This order has already been paid");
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
    expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_SESSION_TTL_SECONDS,
    success_url: `${env.CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.CLIENT_URL}/payment/cancel?order_id=${session.orderId.toHexString()}`,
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
  const orderId = normalizeId(order._id);
  const metadataOrderId = normalizeText(session.metadata?.orderId);
  const referenceOrderId = normalizeText(session.client_reference_id);
  if (!metadataOrderId && !referenceOrderId) {
    return false;
  }
  if (metadataOrderId && metadataOrderId !== orderId) {
    return false;
  }
  if (referenceOrderId && referenceOrderId !== orderId) {
    return false;
  }
  const metadataBuyerId = normalizeText(session.metadata?.buyerId);
  if (!metadataBuyerId || metadataBuyerId !== normalizeId(order.buyerId)) {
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
  transactionId: string = generateTransactionId("txn"),
): Promise<void> {
  const document: PaymentDocument = {
    orderId: order._id,
    buyerId: user.id,
    sellerId: normalizeId(order.sellerId),
    listingId: toLookupId(order.listingId),
    stripeSessionId: session.id,
    stripePaymentIntentId: null,
    checkoutUrl: session.url ?? null,
    transactionId,
    amount: financials.amount,
    currency: financials.currency,
    paymentMethod: "stripe",
    status: "pending",
    refundAmount: 0,
    failureReason: null,
    paidAt: null,
    failedAt: null,
    gatewayResponse: null,
    createdAt: now,
    updatedAt: now,
  };

  await paymentRepository.createPayment(document);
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

  try {
    validateOrderPayable(locked);
    validateUnpaidPaymentStatus(locked);
    await assertOrderListingPayable(locked, user.id);
    await assertNoSuccessfulPayment(orderId);
  } catch (error) {
    await paymentRepository.releaseCheckoutLock(orderId).catch(() => undefined);
    throw error;
  }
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
    const transactionId = generateTransactionId("txn");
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
      await createPendingPayment(
        locked,
        user,
        session,
        financials,
        now,
        transactionId,
      );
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
  if (!listing.sellerId) {
    throw new PaymentError(400, "Listing seller information is invalid");
  }
  assertListingPayable(listing, user.id);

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
      listingSnapshot: buildListingSnapshot(listing, amount),
      createdAt: now,
      updatedAt: now,
    });

    const order = await paymentRepository.findOrderById(orderId);
    if (!order) {
      throw new PaymentError(500, "Unable to create order for checkout");
    }

    const financials = getOrderFinancials(order);
    const product = getProductDetails(order);
    const transactionId = generateTransactionId("txn");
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
      await createPendingPayment(
        order,
        user,
        session,
        financials,
        attachedAt,
        transactionId,
      );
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

export async function createListingOrder(
  input: CreateListingOrderInput,
  user: AuthenticatedUser,
): Promise<CheckoutOrderSummary> {
  await ensurePaymentIndexes();

  const listingId = parseObjectId(input.listingId, "listing id");
  const existingOrder =
    await paymentRepository.findReusableOrderForBuyerAndListing(
      user.id,
      listingId,
    );

  if (existingOrder) {
    const existingListingId = toObjectIdOrNull(existingOrder.listingId);
    const existingListing = existingListingId
      ? await paymentRepository.findListingById(existingListingId)
      : null;

    if (isListingPayableForUser(existingListing, user.id)) {
      return getCheckoutOrderForUser(existingOrder._id.toHexString(), user);
    }
  }

  const listing = await paymentRepository.findListingById(listingId);
  if (!listing) {
    throw new PaymentError(404, "Listing not found");
  }
  if (normalizeId(listing.sellerId) === user.id) {
    throw new PaymentError(400, "You cannot buy your own listing");
  }
  if (!listing.sellerId) {
    throw new PaymentError(400, "Listing seller information is invalid");
  }
  assertListingPayable(listing, user.id);

  const amount = getListingPrice(listing);
  const now = new Date();
  const profile = await paymentRepository.findUserById(user.id);
  const shippingAddress = getUserLocation(profile).trim();

  const reserved = await paymentRepository.reserveListing(
    listingId,
    user.id,
    now,
  );
  if (!reserved) {
    throw new PaymentError(409, "Listing is no longer available");
  }

  let orderId: ObjectId | null = null;
  try {
    orderId = await paymentRepository.createOrder({
      buyerId: user.id,
      sellerId: normalizeId(listing.sellerId),
      listingId: listing._id,
      amount,
      quantity: 1,
      currency: "bdt",
      status: "pending",
      paymentStatus: "unpaid",
      shippingAddress,
      listingSnapshot: buildListingSnapshot(listing, amount),
      createdAt: now,
      updatedAt: now,
    });

    return await getCheckoutOrderForUser(orderId.toHexString(), user);
  } catch (error) {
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

export async function createOrderCheckoutSession(
  input: CreateCheckoutInput,
  user: AuthenticatedUser,
): Promise<CheckoutSessionResult> {
  await ensurePaymentIndexes();

  if (!input.orderId) {
    throw new PaymentError(400, "orderId is required");
  }

  const orderId = parseObjectId(input.orderId, "order id");
  const order = await paymentRepository.findOrderById(orderId);
  if (!order) {
    throw new PaymentError(404, "Order not found");
  }
  if (normalizeId(order.buyerId) !== user.id) {
    throw new PaymentError(403, "You can only pay for your own orders");
  }

  validateOrderForOrderCheckout(order);
  await assertOrderListingPayable(order, user.id);
  await assertNoSuccessfulPayment(orderId);

  if (input.shippingAddress && input.shippingAddress.trim()) {
    await paymentRepository.updateOrderShippingAddress(
      orderId,
      input.shippingAddress.trim(),
      new Date(),
    );
  }

  return createCheckoutForOrder(order, user);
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
  validateUnpaidPaymentStatus(order);
  await assertOrderListingPayable(order, user.id);
  await assertNoSuccessfulPayment(orderId);

  if (input.shippingAddress && input.shippingAddress.trim()) {
    await paymentRepository.updateOrderShippingAddress(
      orderId,
      input.shippingAddress.trim(),
      new Date(),
    );
  }

  return createCheckoutForOrder(order, user);
}

export async function getCheckoutOrderForUser(
  orderIdValue: string,
  user: AuthenticatedUser,
): Promise<CheckoutOrderSummary> {
  const orderId = parseObjectId(orderIdValue, "order id");
  const order = await paymentRepository.findOrderById(orderId);
  if (!order) {
    throw new PaymentError(404, "Order not found");
  }
  if (normalizeId(order.buyerId) !== user.id) {
    throw new PaymentError(403, "You can only checkout your own orders");
  }

  const listingId = toObjectIdOrNull(order.listingId);
  const sellerId = toLookupId(order.sellerId);
  const [listing, seller] = await Promise.all([
    listingId
      ? paymentRepository.findListingById(listingId)
      : Promise.resolve(null),
    sellerId
      ? paymentRepository.findUserById(sellerId)
      : Promise.resolve(null),
  ]);

  const product = getCheckoutProduct(order, listing);
  const sellerInfo = getCheckoutSeller(order, seller);
  const orderStatus = getEffectiveOrderStatus(order);
  const paymentStatus = getEffectivePaymentStatus(order);

  let unavailableReason: string | null = null;
  if (orderStatus === "cancelled") {
    unavailableReason =
      "This order has been cancelled and can no longer be paid.";
  } else if (paymentStatus === "paid") {
    unavailableReason = "This order has already been paid.";
  } else if (paymentStatus === "refunded") {
    unavailableReason = "This order has already been refunded.";
  } else if (!PAYABLE_ORDER_PAYMENT_STATUSES.has(paymentStatus)) {
    unavailableReason = "This order is not currently awaiting payment.";
  } else if (!isListingPayableForUser(listing, user.id)) {
    unavailableReason = "This listing is no longer available for purchase.";
  }

  const rawAmount = Number(order.amount);
  const amount =
    Number.isFinite(rawAmount) && rawAmount >= 0 ? rawAmount : 0;

  return {
    orderId: order._id.toHexString(),
    orderNumber: normalizeText(order.orderNumber) || null,
    orderStatus,
    paymentStatus,
    canPay: unavailableReason === null,
    unavailableReason,
    product,
    seller: sellerInfo,
    shippingAddress: normalizeText(order.shippingAddress),
    amount,
    currency: normalizeText(order.currency).toLowerCase() || "bdt",
    createdAt: toIsoDate(order.createdAt),
    updatedAt: toIsoDate(order.updatedAt),
  };
}

export async function getPaymentStatusForUser(
  input: PaymentStatusQuery,
  user: AuthenticatedUser,
): Promise<PaymentStatusResult> {
  const sessionId = normalizeText(input.sessionId);
  const inputOrderId = normalizeText(input.orderId);
  if (!sessionId && !inputOrderId) {
    throw new PaymentError(400, "orderId or sessionId is required");
  }

  let orderId = inputOrderId
    ? parseObjectId(inputOrderId, "order id")
    : null;
  let sessionPayment: PaymentDocument | null = null;

  if (sessionId) {
    sessionPayment = await paymentRepository.findPaymentBySessionId(sessionId);
    if (sessionPayment) {
      const paymentOrderId = toObjectIdOrNull(sessionPayment.orderId);
      if (!paymentOrderId) {
        throw new PaymentError(
          404,
          "Order not found for this checkout session",
        );
      }
      if (orderId && !paymentOrderId.equals(orderId)) {
        throw new PaymentError(
          400,
          "Checkout session does not belong to this order",
        );
      }
      orderId = paymentOrderId;
    }
  }

  if (!orderId && sessionId) {
    const orderBySession =
      await paymentRepository.findOrderByStripeSessionId(sessionId);
    if (orderBySession) {
      orderId = orderBySession._id;
    }
  }

  if (!orderId) {
    throw new PaymentError(404, "Payment status not found");
  }

  const order = await paymentRepository.findOrderById(orderId);
  if (!order) {
    throw new PaymentError(404, "Order not found");
  }
  if (normalizeId(order.buyerId) !== user.id) {
    throw new PaymentError(
      403,
      "You can only view payment status for your own orders",
    );
  }

  const payments = await paymentRepository.findPaymentsByOrderId(orderId, 25);
  const matchingSessionPayment = sessionId
    ? payments.find(
        (payment) => normalizeText(payment.stripeSessionId) === sessionId,
      ) ?? sessionPayment
    : null;
  const latestSuccessfulPayment =
    payments.find(
      (payment) =>
        payment.status === "paid" || payment.status === "refunded",
    ) ?? null;
  const relevantPayment =
    matchingSessionPayment ?? latestSuccessfulPayment ?? payments[0] ?? null;

  const orderPaymentStatus = getEffectivePaymentStatus(order);
  let status: PaymentResultStatus;
  if (
    orderPaymentStatus === "paid" ||
    orderPaymentStatus === "refunded" ||
    orderPaymentStatus === "failed"
  ) {
    status = orderPaymentStatus;
  } else if (orderPaymentStatus === "pending") {
    status = "pending";
  } else if (relevantPayment) {
    status = toPaymentResultStatus(relevantPayment.status);
  } else if (sessionId) {
    status = "pending";
  } else {
    status = orderPaymentStatus === "unpaid" ? "unpaid" : "pending";
  }

  const verified = status === "paid" || status === "refunded";
  const verifiedPayment =
    verified &&
    relevantPayment &&
    (relevantPayment.status === "paid" ||
      relevantPayment.status === "refunded")
      ? relevantPayment
      : latestSuccessfulPayment;
  const rawAmount = Number(order.amount);
  const amount =
    Number.isFinite(rawAmount) && rawAmount > 0
      ? rawAmount
      : relevantPayment?.amount ?? latestSuccessfulPayment?.amount ?? null;
  const currency =
    normalizeText(order.currency).toLowerCase() ||
    normalizeText(relevantPayment?.currency).toLowerCase() ||
    "bdt";
  const failureReason =
    status === "failed"
      ? normalizeText(relevantPayment?.failureReason) ||
        normalizeText(order.paymentFailureReason) ||
        null
      : null;

  return {
    orderId: orderId.toHexString(),
    orderNumber: normalizeText(order.orderNumber) || null,
    sessionId:
      sessionId ||
      normalizeText(relevantPayment?.stripeSessionId) ||
      normalizeText(order.stripeSessionId) ||
      null,
    status,
    verified,
    pendingVerification:
      !verified && (status === "pending" || status === "unpaid"),
    transactionId: verified
      ? normalizeText(verifiedPayment?.transactionId) ||
        normalizeText(order.stripePaymentIntentId) ||
        null
      : null,
    amount,
    currency,
    orderStatus: getEffectiveOrderStatus(order),
    paidAt: verified
      ? toIsoDate(verifiedPayment?.paidAt ?? order.paidAt)
      : null,
    createdAt: toIsoDate(order.createdAt ?? relevantPayment?.createdAt),
    failureReason,
  };
}

function extractSessionOrderId(session: Stripe.Checkout.Session): ObjectId {
  const metadataOrderId = normalizeText(session.metadata?.orderId);
  const referenceOrderId = normalizeText(session.client_reference_id);

  if (!metadataOrderId) {
    throw new PaymentError(
      400,
      "Checkout session is missing order metadata",
    );
  }
  if (referenceOrderId && metadataOrderId !== referenceOrderId) {
    throw new PaymentError(
      400,
      "Checkout session order reference mismatch",
    );
  }
  return parseObjectId(metadataOrderId, "order id");
}

function paymentMatchesStripeTransaction(
  payment: PaymentDocument,
  sessionId: string,
  paymentIntentId: string | null,
): boolean {
  if (normalizeText(payment.stripeSessionId) === sessionId) return true;
  if (!paymentIntentId) return false;
  return (
    normalizeText(payment.stripePaymentIntentId) === paymentIntentId ||
    normalizeText(payment.transactionId) === paymentIntentId
  );
}

function orderMatchesStripeTransaction(
  order: PaymentOrderDocument,
  sessionId: string,
  paymentIntentId: string | null,
): boolean {
  if (normalizeText(order.stripeSessionId) === sessionId) return true;
  return Boolean(
    paymentIntentId &&
      normalizeText(order.stripePaymentIntentId) === paymentIntentId,
  );
}

async function syncPaidPayment(
  order: PaymentOrderDocument,
  session: Stripe.Checkout.Session,
  paymentIntentId: string | null,
  financials: OrderFinancials,
  now: Date,
  dbSession?: ClientSession,
) {
  const metadataBuyerId = normalizeText(session.metadata?.buyerId);
  if (
    !metadataBuyerId ||
    normalizeId(order.buyerId) !== metadataBuyerId
  ) {
    throw new PaymentError(
      400,
      "Checkout session buyer does not match order buyer",
    );
  }

  await paymentRepository.markPaymentPaid(
    {
      orderId: order._id,
      buyerId: normalizeId(order.buyerId),
      sellerId: normalizeId(order.sellerId),
      listingId: toLookupId(order.listingId),
      sessionId: session.id,
      paymentIntentId,
      transactionId: generateTransactionId("txn"),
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
    },
    dbSession,
  );
}

async function markListingSoldIfNeeded(
  order: PaymentOrderDocument,
  now: Date,
  dbSession?: ClientSession,
) {
  const listingId = toObjectIdOrNull(order.listingId);
  if (!listingId) return { matchedCount: 0, modifiedCount: 0 };
  return paymentRepository.markListingSold(
    listingId,
    normalizeId(order.buyerId),
    now,
    dbSession,
  );
}

async function handleCheckoutPaid(
  session: Stripe.Checkout.Session,
  dbSession?: ClientSession,
): Promise<boolean> {
  if (session.payment_status !== "paid") {
    return false;
  }

  const orderId = extractSessionOrderId(session);
  const order = await paymentRepository.findOrderById(orderId, dbSession);
  if (!order) {
    throw new PaymentError(404, "Order not found for checkout session");
  }

  const metadataOrderId = normalizeText(session.metadata?.orderId);
  if (metadataOrderId !== orderId.toHexString()) {
    throw new PaymentError(400, "Checkout session order metadata mismatch");
  }
  const metadataBuyerId = normalizeText(session.metadata?.buyerId);
  if (!metadataBuyerId || normalizeId(order.buyerId) !== metadataBuyerId) {
    throw new PaymentError(400, "Checkout session buyer mismatch");
  }
  const metadataListingId = normalizeText(session.metadata?.listingId);
  if (metadataListingId && metadataListingId !== normalizeId(order.listingId)) {
    throw new PaymentError(400, "Checkout session listing mismatch");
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
    typeof session.amount_total !== "number" ||
    session.amount_total !== financials.amountInCents
  ) {
    throw new PaymentError(
      400,
      "Payment amount does not match the order total",
    );
  }
  const sessionCurrency = normalizeText(session.currency).toLowerCase();
  if (!sessionCurrency || sessionCurrency !== financials.currency) {
    throw new PaymentError(
      400,
      "Payment currency does not match the order currency",
    );
  }

  const paymentIntentId = getStripeId(session.payment_intent);

  const existingPaymentBySession =
    await paymentRepository.findPaymentBySessionId(session.id, dbSession);
  if (
    existingPaymentBySession &&
    normalizeId(existingPaymentBySession.orderId) !== orderId.toHexString()
  ) {
    throw new PaymentError(
      400,
      "Checkout session payment does not belong to this order",
    );
  }
  if (paymentIntentId) {
    const existingPaymentByIntent =
      await paymentRepository.findPaymentByPaymentIntentId(
        paymentIntentId,
        dbSession,
      );
    if (
      existingPaymentByIntent &&
      normalizeId(existingPaymentByIntent.orderId) !== orderId.toHexString()
    ) {
      throw new PaymentError(
        400,
        "Payment intent does not belong to this order",
      );
    }
  }

  const now = new Date();

  if (paymentStatus === "paid") {
    const sameTransaction = orderMatchesStripeTransaction(
      order,
      session.id,
      paymentIntentId,
    );

    if (!sameTransaction) {
      const existingPaid =
        await paymentRepository.findPaidPaymentForOrder(orderId, dbSession);
      if (
        !existingPaid ||
        !paymentMatchesStripeTransaction(
          existingPaid,
          session.id,
          paymentIntentId,
        )
      ) {
        await paymentRepository.markPaymentFailedBySession(
          session.id,
          "Order has already been paid with a different transaction",
          now,
          dbSession,
        );
        return false;
      }
    }

    await syncPaidPayment(
      order,
      session,
      paymentIntentId,
      financials,
      now,
      dbSession,
    );
    await markListingSoldIfNeeded(order, now, dbSession);
    return false;
  }

  const existingSuccessful =
    await paymentRepository.findLatestSuccessfulPaymentForOrder(
      orderId,
      dbSession,
    );
  if (
    existingSuccessful &&
    !paymentMatchesStripeTransaction(
      existingSuccessful,
      session.id,
      paymentIntentId,
    )
  ) {
    await paymentRepository.markPaymentFailedBySession(
      session.id,
      "Order has already been paid with a different transaction",
      now,
      dbSession,
    );
    return false;
  }

  const listingId = toObjectIdOrNull(order.listingId);
  if (!listingId) {
    await paymentRepository.markPaymentFailedBySession(
      session.id,
      "Order listing is invalid",
      now,
      dbSession,
    );
    return false;
  }

  const listing = await paymentRepository.findListingById(
    listingId,
    dbSession,
  );
  if (!isListingPayableForUser(listing, normalizeId(order.buyerId))) {
    await paymentRepository.markPaymentFailedBySession(
      session.id,
      "Listing is no longer available",
      now,
      dbSession,
    );
    return false;
  }

  const competingPaidOrder = await paymentRepository.findPaidOrderForListing(
    listingId,
    orderId,
    dbSession,
  );
  if (competingPaidOrder) {
    await paymentRepository.markPaymentFailedBySession(
      session.id,
      "Listing has already been sold",
      now,
      dbSession,
    );
    return false;
  }

  const soldAt = new Date();
  const listingClaim = await paymentRepository.markListingSold(
    listingId,
    normalizeId(order.buyerId),
    soldAt,
    dbSession,
  );
  if (listingClaim.matchedCount === 0) {
    const refreshed = await paymentRepository.findOrderById(orderId, dbSession);
    if (
      refreshed &&
      getEffectivePaymentStatus(refreshed) === "paid" &&
      orderMatchesStripeTransaction(refreshed, session.id, paymentIntentId)
    ) {
      await syncPaidPayment(
        refreshed,
        session,
        paymentIntentId,
        financials,
        now,
        dbSession,
      );
      return false;
    }
    await paymentRepository.markPaymentFailedBySession(
      session.id,
      "Listing is no longer available",
      now,
      dbSession,
    );
    return false;
  }

  let updatedOrder: PaymentOrderDocument | null;
  try {
    updatedOrder = await paymentRepository.markOrderPaid(
      orderId,
      session.id,
      paymentIntentId,
      now,
      dbSession,
    );
  } catch (error) {
    await paymentRepository
      .revertListingSale(listingId, soldAt, new Date(), dbSession)
      .catch(() => undefined);
    throw error;
  }

  if (!updatedOrder) {
    const refreshed = await paymentRepository.findOrderById(
      orderId,
      dbSession,
    );
    if (!refreshed) {
      await paymentRepository
        .revertListingSale(listingId, soldAt, new Date(), dbSession)
        .catch(() => undefined);
      throw new PaymentError(404, "Order not found for checkout session");
    }

    const refreshedPaymentStatus = getEffectivePaymentStatus(refreshed);
    if (refreshedPaymentStatus === "paid") {
      const sameTransaction = orderMatchesStripeTransaction(
        refreshed,
        session.id,
        paymentIntentId,
      );
      if (!sameTransaction) {
        const existingPaid =
          await paymentRepository.findPaidPaymentForOrder(orderId, dbSession);
        if (
          !existingPaid ||
          !paymentMatchesStripeTransaction(
            existingPaid,
            session.id,
            paymentIntentId,
          )
        ) {
          await paymentRepository.markPaymentFailedBySession(
            session.id,
            "Order has already been paid with a different transaction",
            now,
            dbSession,
          );
          return false;
        }
      }
      await syncPaidPayment(
        refreshed,
        session,
        paymentIntentId,
        financials,
        now,
        dbSession,
      );
      return false;
    }

    await paymentRepository
      .revertListingSale(listingId, soldAt, new Date(), dbSession)
      .catch(() => undefined);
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
    financials,
    now,
    dbSession,
  );
  return true;
}

async function handleCheckoutFailed(
  session: Stripe.Checkout.Session,
  reason: string,
  dbSession?: ClientSession,
): Promise<boolean> {
  const orderId = extractSessionOrderId(session);
  const order = await paymentRepository.findOrderById(orderId, dbSession);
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
    dbSession,
  );

  // Failure/expiry events for a superseded checkout session must not cancel
  // an order that has already been retried with a newer session.
  const currentSessionId = normalizeText(order.stripeSessionId);
  if (currentSessionId && currentSessionId !== session.id) {
    return false;
  }

  const updatedOrder = await paymentRepository.markOrderPaymentFailed(
    orderId,
    reason,
    now,
    true,
    dbSession,
  );

  if (updatedOrder) {
    const listingId = toObjectIdOrNull(order.listingId);
    if (listingId) {
      await paymentRepository.releaseListingReservation(
        listingId,
        normalizeId(order.buyerId),
        now,
        dbSession,
      );
    }
  }

  return Boolean(updatedOrder);
}

async function handlePaymentIntentFailed(
  paymentIntent: Stripe.PaymentIntent,
  dbSession?: ClientSession,
): Promise<boolean> {
  const rawOrderId = normalizeText(paymentIntent.metadata?.orderId);
  if (!rawOrderId || !OBJECT_ID_PATTERN.test(rawOrderId)) {
    return false;
  }

  const orderId = new ObjectId(rawOrderId);
  const order = await paymentRepository.findOrderById(orderId, dbSession);
  if (!order) return false;

  const metadataBuyerId = normalizeText(paymentIntent.metadata?.buyerId);
  if (metadataBuyerId && metadataBuyerId !== normalizeId(order.buyerId)) {
    throw new PaymentError(
      400,
      "Payment intent buyer does not match order buyer",
    );
  }
  const financials = getOrderFinancials(order);
  const intentCurrency = normalizeText(paymentIntent.currency).toLowerCase();
  if (intentCurrency && intentCurrency !== financials.currency) {
    throw new PaymentError(
      400,
      "Payment intent currency does not match the order currency",
    );
  }
  if (
    typeof paymentIntent.amount === "number" &&
    paymentIntent.amount > 0 &&
    paymentIntent.amount !== financials.amountInCents
  ) {
    throw new PaymentError(
      400,
      "Payment intent amount does not match the order total",
    );
  }

  const paymentStatus = getEffectivePaymentStatus(order);
  if (paymentStatus === "paid" || paymentStatus === "refunded") {
    return false;
  }

  const reason =
    normalizeText(paymentIntent.last_payment_error?.message) ||
    "Stripe payment attempt failed";
  const now = new Date();
  await paymentRepository.markPaymentFailedByOrder(
    orderId,
    reason,
    now,
    dbSession,
  );
  const updated = await paymentRepository.markOrderPaymentFailed(
    orderId,
    reason,
    now,
    false,
    dbSession,
  );
  return Boolean(updated);
}

async function processStripeEvent(
  event: Stripe.Event,
  dbSession?: ClientSession,
): Promise<boolean> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return handleCheckoutPaid(
        event.data.object as Stripe.Checkout.Session,
        dbSession,
      );
    case "checkout.session.async_payment_failed":
      return handleCheckoutFailed(
        event.data.object as Stripe.Checkout.Session,
        "Checkout payment failed",
        dbSession,
      );
    case "checkout.session.expired":
      return handleCheckoutFailed(
        event.data.object as Stripe.Checkout.Session,
        "Checkout session expired",
        dbSession,
      );
    case "payment_intent.payment_failed":
      return handlePaymentIntentFailed(
        event.data.object as Stripe.PaymentIntent,
        dbSession,
      );
    case "refund.created":
    case "refund.updated":
    case "refund.failed":
    case "charge.refund.updated":
      return handleStripeRefundWebhook(
        event.data.object as Stripe.Refund,
        dbSession,
      );
    case "charge.refunded":
      return handleChargeRefundedWebhook(
        event.data.object as Stripe.Charge,
        dbSession,
      );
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
    const processed = await runPaymentTransaction(async (dbSession) => {
      const result = await processStripeEvent(event, dbSession);
      await paymentRepository.completeWebhookEvent(
        eventId,
        new Date(),
        dbSession,
      );
      return result;
    });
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

const DEFAULT_BUYER_HISTORY_LIMIT = 20;
const MAX_BUYER_HISTORY_LIMIT = 50;

function getBuyerPaymentProduct(
  payment: PaymentDocument,
  order: PaymentOrderDocument | null,
  listing: PaymentListingDocument | null,
): BuyerPaymentProduct {
  const snapshot = order?.listingSnapshot;
  const images = Array.isArray(listing?.images)
    ? listing.images.filter(
        (image): image is string =>
          typeof image === "string" && image.trim().length > 0,
      )
    : [];
  const listingIdRaw = order?.listingId ?? payment.listingId;
  const listingId =
    listingIdRaw === undefined || listingIdRaw === null
      ? null
      : normalizeId(listingIdRaw) || null;
  const quantityRaw = Number(order?.quantity);

  return {
    listingId,
    title:
      normalizeText(snapshot?.title) ||
      normalizeText(listing?.title) ||
      "Listing unavailable",
    image: normalizeText(snapshot?.image) || images[0] || null,
    quantity:
      Number.isFinite(quantityRaw) && quantityRaw > 0
        ? Math.max(1, Math.trunc(quantityRaw))
        : 1,
  };
}

function serializeBuyerPayment(
  payment: PaymentDocument,
  order: PaymentOrderDocument | null,
  listing: PaymentListingDocument | null,
): BuyerPaymentHistoryItem {
  const paymentId =
    typeof payment._id === "string"
      ? payment._id
      : payment._id?.toHexString() ?? "";
  const amountRaw = Number(payment.amount);
  const status = toPaymentStatus(payment.status);

  return {
    id: paymentId,
    transactionId: normalizeText(payment.transactionId),
    orderId: normalizeId(payment.orderId),
    orderNumber: normalizeText(order?.orderNumber) || null,
    product: getBuyerPaymentProduct(payment, order, listing),
    amount: Number.isFinite(amountRaw) && amountRaw >= 0 ? amountRaw : 0,
    currency: normalizeText(payment.currency).toLowerCase() || "bdt",
    paymentMethod:
      normalizeText(payment.paymentMethod) ||
      normalizeText(payment.method) ||
      "stripe",
    status,
    paymentDate:
      toIsoDate(payment.paidAt) ??
      toIsoDate(payment.createdAt) ??
      toIsoDate(payment.updatedAt),
    createdAt: toIsoDate(payment.createdAt),
  };
}

export async function getBuyerPaymentHistory(
  query: BuyerPaymentHistoryQuery,
  user: AuthenticatedUser,
): Promise<BuyerPaymentHistoryResult> {
  const parsed = buyerPaymentHistoryQuerySchema.safeParse(query ?? {});
  if (!parsed.success) {
    throw new PaymentError(
      400,
      parsed.error.issues[0]?.message || "Invalid payment history query",
    );
  }

  const data = parsed.data;
  const page = data.page ?? 1;
  const limit = Math.min(
    data.limit ?? DEFAULT_BUYER_HISTORY_LIMIT,
    MAX_BUYER_HISTORY_LIMIT,
  );
  const status =
    data.status && data.status !== "all" ? data.status : undefined;
  const search = data.search?.trim() || undefined;

  const { items, total } = await paymentRepository.findBuyerPaymentHistory({
    buyerId: user.id,
    status,
    search,
    skip: (page - 1) * limit,
    limit,
    sort: data.sort ?? "newest",
  });

  return {
    items: items.map((item) =>
      serializeBuyerPayment(item, item.order ?? null, item.listing ?? null),
    ),
    page,
    limit,
    total,
    totalPages: total > 0 ? Math.ceil(total / limit) : 0,
  };
}

export async function getBuyerPaymentDetail(
  paymentIdValue: string,
  user: AuthenticatedUser,
): Promise<BuyerPaymentDetail> {
  const paymentId = parseObjectId(paymentIdValue, "payment id");
  const payment = await paymentRepository.findBuyerPaymentById(
    paymentId,
    user.id,
  );
  if (!payment) {
    throw new PaymentError(404, "Payment not found");
  }

  const orderId = toObjectIdOrNull(payment.orderId);
  const order = orderId
    ? await paymentRepository.findOrderById(orderId)
    : null;
  const listingId = toObjectIdOrNull(order?.listingId ?? payment.listingId);
  const listing = listingId
    ? await paymentRepository.findListingById(listingId)
    : null;

  const base = serializeBuyerPayment(payment, order, listing);
  const refundAmountRaw = Number(payment.refundAmount);

  return {
    ...base,
    updatedAt: toIsoDate(payment.updatedAt),
    paidAt: toIsoDate(payment.paidAt),
    sessionId: normalizeText(payment.stripeSessionId) || null,
    paymentIntentId: normalizeText(payment.stripePaymentIntentId) || null,
    refundId: normalizeText(payment.stripeRefundId) || null,
    refundAmount:
      Number.isFinite(refundAmountRaw) && refundAmountRaw >= 0
        ? refundAmountRaw
        : 0,
    refundStatus: normalizeText(payment.refundStatus) || null,
    refundReason: normalizeText(payment.refundReason) || null,
    refundedAt: toIsoDate(payment.refundedAt),
    failureReason: normalizeText(payment.failureReason) || null,
    orderStatus: order ? getEffectiveOrderStatus(order) : null,
    orderPaymentStatus: order ? getEffectivePaymentStatus(order) : null,
    shippingAddress: normalizeText(order?.shippingAddress) || null,
  };
}

function serializePaymentRecord(payment: PaymentDocument): PaymentRecordView {
  const paymentId =
    typeof payment._id === "string"
      ? payment._id
      : payment._id?.toHexString() ?? "";
  const amountRaw = Number(payment.amount);

  return {
    id: paymentId,
    transactionId: normalizeText(payment.transactionId),
    orderId: normalizeId(payment.orderId),
    buyerId: normalizeId(payment.buyerId) || null,
    sellerId: normalizeId(payment.sellerId) || null,
    listingId: normalizeId(payment.listingId) || null,
    amount: Number.isFinite(amountRaw) && amountRaw >= 0 ? amountRaw : 0,
    currency: normalizeText(payment.currency).toLowerCase() || "bdt",
    paymentMethod:
      normalizeText(payment.paymentMethod) ||
      normalizeText(payment.method) ||
      "stripe",
    stripeSessionId: normalizeText(payment.stripeSessionId) || null,
    stripePaymentIntentId:
      normalizeText(payment.stripePaymentIntentId) || null,
    status: toPaymentStatus(payment.status),
    paidAt: toIsoDate(payment.paidAt),
    createdAt: toIsoDate(payment.createdAt),
    updatedAt: toIsoDate(payment.updatedAt),
    failureReason: normalizeText(payment.failureReason) || null,
  };
}

function canViewOrderPayments(
  order: PaymentOrderDocument,
  payment: PaymentDocument | null,
  user: AuthenticatedUser,
): boolean {
  if (user.role === "admin") return true;
  const isBuyer =
    normalizeId(order.buyerId) === user.id ||
    (payment !== null && normalizeId(payment.buyerId) === user.id);
  if (user.role === "seller") {
    const isSeller =
      normalizeId(order.sellerId) === user.id ||
      (payment !== null && normalizeId(payment.sellerId) === user.id);
    return isSeller || isBuyer;
  }
  return isBuyer;
}

export async function getMyPayments(
  query: {
    status?: string;
    page?: number | string;
    limit?: number | string;
    sort?: string;
  },
  user: AuthenticatedUser,
): Promise<PaymentRecordListResult> {
  const parsed = myPaymentsQuerySchema.safeParse(query ?? {});
  if (!parsed.success) {
    throw new PaymentError(
      400,
      parsed.error.issues[0]?.message || "Invalid payments query",
    );
  }

  const data = parsed.data;
  const page = data.page ?? 1;
  const limit = Math.min(
    data.limit ?? DEFAULT_BUYER_HISTORY_LIMIT,
    MAX_BUYER_HISTORY_LIMIT,
  );
  const status =
    data.status && data.status !== "all" ? data.status : undefined;
  const roleFilter =
    user.role === "admin"
      ? {}
      : user.role === "seller"
        ? { sellerId: user.id }
        : { buyerId: user.id };

  const { items, total } = await paymentRepository.findPaymentHistory({
    ...roleFilter,
    status,
    skip: (page - 1) * limit,
    limit,
    sort: data.sort ?? "newest",
  });

  return {
    items: items.map(serializePaymentRecord),
    page,
    limit,
    total,
    totalPages: total > 0 ? Math.ceil(total / limit) : 0,
  };
}

export async function getOrderPaymentsForUser(
  orderIdValue: string,
  user: AuthenticatedUser,
): Promise<OrderPaymentListResult> {
  const orderId = parseObjectId(orderIdValue, "order id");
  const order = await paymentRepository.findOrderById(orderId);
  if (!order) {
    throw new PaymentError(404, "Order not found");
  }
  if (!canViewOrderPayments(order, null, user)) {
    throw new PaymentError(
      403,
      "You are not allowed to view payments for this order",
    );
  }

  const payments = await paymentRepository.findPaymentsByOrderId(orderId, 100);
  const items = payments.map(serializePaymentRecord);
  return {
    items,
    orderId: orderId.toHexString(),
    orderNumber: normalizeText(order.orderNumber) || null,
    total: items.length,
  };
}

export async function getPaymentByTransactionIdForUser(
  transactionIdValue: string,
  user: AuthenticatedUser,
): Promise<PaymentRecordView> {
  const transactionId = normalizeText(transactionIdValue);
  if (!transactionId) {
    throw new PaymentError(400, "Transaction id is required");
  }
  if (transactionId.length > 255) {
    throw new PaymentError(400, "Transaction id is too long");
  }

  const payment = await paymentRepository.findPaymentByTransactionId(
    transactionId,
  );
  if (!payment) {
    throw new PaymentError(404, "Payment not found");
  }

  const orderId = toObjectIdOrNull(payment.orderId);
  const order = orderId
    ? await paymentRepository.findOrderById(orderId)
    : null;

  if (user.role !== "admin") {
    const allowed = order
      ? canViewOrderPayments(order, payment, user)
      : user.role === "seller"
        ? normalizeId(payment.sellerId) === user.id
        : normalizeId(payment.buyerId) === user.id;
    if (!allowed) {
      throw new PaymentError(
        403,
        "You are not allowed to view this payment",
      );
    }
  }

  return serializePaymentRecord(payment);
}

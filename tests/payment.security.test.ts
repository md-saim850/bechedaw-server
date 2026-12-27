import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

// Configure the isolated test environment BEFORE importing application
// modules (env.ts parses process.env at import time, and dotenv does not
// overwrite variables that already exist).
const testDbName = `bechedaw_paytest_${process.pid}_${Date.now().toString(36)}`;
process.env.DB_NAME = testDbName;

const TEST_ISSUER = "http://localhost:3000";
const TEST_AUDIENCE = "http://localhost:5000";
process.env.CLIENT_URL = "http://localhost:3000";
process.env.AUTH_ISSUER = TEST_ISSUER;
process.env.AUTH_AUDIENCE = TEST_AUDIENCE;

const jose = await import("jose");
const { publicKey: jwtPublicKey, privateKey: jwtPrivateKey } =
  await jose.generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
const publicJwk = await jose.exportJWK(jwtPublicKey);
publicJwk.kid = "payment-security-test-key";
publicJwk.alg = "EdDSA";
publicJwk.use = "sig";

const jwksServer = createServer((req, res) => {
  if (req.url === "/api/auth/jwks") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ keys: [publicJwk] }));
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ message: "Not found" }));
});
await new Promise<void>((resolve) => {
  jwksServer.listen(0, "127.0.0.1", () => resolve());
});
const jwksPort = (jwksServer.address() as AddressInfo).port;
process.env.BETTER_AUTH_URL = `http://127.0.0.1:${jwksPort}`;

const { MongoClient, ObjectId } = await import("mongodb");
const { db, mongoClient, connectDatabase } = await import(
  "../src/config/database.js"
);
const { env } = await import("../src/config/env.js");
const { stripe } = await import("../src/config/stripe.js");
const paymentService = await import(
  "../src/modules/payments/payment.service.js"
);
const paymentRefundService = await import(
  "../src/modules/payments/payment.refund.service.js"
);
const { paymentRepository, ensurePaymentIndexes } = await import(
  "../src/modules/payments/payment.repository.js"
);
const { PaymentError } = await import(
  "../src/modules/payments/payment.errors.js"
);
const { app } = await import("../src/app.js");

const apiServer = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => apiServer.once("listening", () => resolve()));
const apiPort = (apiServer.address() as AddressInfo).port;
const baseUrl = `http://127.0.0.1:${apiPort}`;

if (
  !/^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY) ||
  !/^whsec_/.test(env.STRIPE_WEBHOOK_SECRET)
) {
  throw new Error(
    "Payment security tests require a Stripe test-mode secret key and a whsec_ webhook signing secret",
  );
}

await connectDatabase();
await mongoClient.connect();
await ensurePaymentIndexes();

beforeEach(async () => {
  await Promise.all(
    ["user", "listings", "orders", "payments", "refunds", "stripeWebhookEvents"].map(
      (name) => db.collection(name).deleteMany({}),
    ),
  );
});

after(async () => {
  await db.dropDatabase().catch(() => undefined);
  await mongoClient.close().catch(() => undefined);
  await new Promise<void>((resolve) => apiServer.close(() => resolve()));
  await new Promise<void>((resolve) => jwksServer.close(() => resolve()));
});

interface TestUser {
  id: string;
  email: string;
  name: string;
  role: "user" | "seller" | "admin";
  token: string;
}

async function signToken(userId: string): Promise<string> {
  return new jose.SignJWT({})
    .setProtectedHeader({ alg: "EdDSA", kid: publicJwk.kid })
    .setIssuer(TEST_ISSUER)
    .setAudience(TEST_AUDIENCE)
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(jwtPrivateKey);
}

async function createUser(
  role: TestUser["role"],
  extra: Record<string, unknown> = {},
): Promise<TestUser> {
  const _id = new ObjectId();
  const id = _id.toHexString();
  const email = `${role}-${id}@bechedaw.test`;
  const name = `Test ${role}`;
  await db.collection("user").insertOne({
    _id,
    email,
    name,
    role,
    sellerStatus: role === "seller" ? "approved" : "none",
    isBanned: false,
    address: { fullAddress: "House 1, Road 2, Dhaka" },
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  });
  return { id, email, name, role, token: await signToken(id) };
}

function authUser(user: TestUser) {
  return { id: user.id, email: user.email, role: user.role };
}

async function createListing(
  seller: TestUser,
  overrides: Record<string, unknown> = {},
) {
  const _id = new ObjectId();
  await db.collection("listings").insertOne({
    _id,
    sellerId: seller.id,
    title: "Test Bicycle",
    description: "A test listing used by the payment security suite",
    images: ["https://i.ibb.co/test/bicycle.jpg"],
    price: 1500,
    currency: "bdt",
    categoryId: new ObjectId().toHexString(),
    condition: "Good",
    location: "Dhaka",
    status: "approved",
    isDeleted: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });
  return { id: _id.toHexString(), objectId: _id };
}

async function setupListing(overrides: Record<string, unknown> = {}) {
  const seller = await createUser("seller");
  const buyer = await createUser("user");
  const listing = await createListing(seller, overrides);
  return { seller, buyer, listing, listingId: listing.id };
}

function orderDoc(orderId: string) {
  return db.collection("orders").findOne({ _id: new ObjectId(orderId) });
}

function paymentDocsForOrder(orderId: string) {
  const oid = new ObjectId(orderId);
  return db
    .collection("payments")
    .find({ $or: [{ orderId: oid }, { orderId: orderId }] })
    .toArray();
}

async function apiRequest(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
) {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    body =
      typeof options.body === "string"
        ? options.body
        : JSON.stringify(options.body);
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body,
  });
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return {
    status: response.status,
    body: parsed as Record<string, any>,
  };
}

function makeEvent(type: string, object: Record<string, unknown>, id?: string) {
  return {
    id: id ?? `evt_test_${randomUUID()}`,
    object: "event",
    api_version: "2024-06-20",
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type,
    data: { object },
  };
}

async function postWebhook(
  event: Record<string, unknown>,
  options: { signature?: string; omitSignature?: boolean } = {},
) {
  const payload = JSON.stringify(event);
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (!options.omitSignature) {
    headers["stripe-signature"] =
      options.signature ??
      stripe.webhooks.generateTestHeaderString({
        payload,
        secret: env.STRIPE_WEBHOOK_SECRET,
      });
  }
  const response = await fetch(`${baseUrl}/api/payments/webhook`, {
    method: "POST",
    headers,
    body: payload,
  });
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return {
    status: response.status,
    body: parsed as Record<string, any>,
  };
}

async function createPendingOrder() {
  const { seller, buyer, listing, listingId } = await setupListing();
  const summary = await paymentService.createListingOrder(
    { listingId },
    authUser(buyer),
  );
  const checkout = await paymentService.createOrderCheckoutSession(
    { orderId: summary.orderId },
    authUser(buyer),
  );
  return { seller, buyer, listing, listingId, summary, checkout };
}

function paidSessionObject(
  orderId: string,
  buyer: TestUser,
  checkout: { sessionId: string },
  paymentIntentId: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: checkout.sessionId,
    object: "checkout.session",
    mode: "payment",
    status: "complete",
    payment_status: "paid",
    amount_total: 150000,
    currency: "bdt",
    client_reference_id: orderId,
    metadata: {
      orderId,
      buyerId: buyer.id,
    },
    payment_intent: paymentIntentId,
    ...overrides,
  };
}

async function createRealTestPaymentIntent(
  orderId: string,
  buyer: TestUser,
  options: {
    amount?: number;
    currency?: string;
    paymentMethod?: string;
  } = {},
) {
  return stripe.paymentIntents.create({
    amount: options.amount ?? 150000,
    currency: options.currency ?? "bdt",
    payment_method: options.paymentMethod ?? "pm_card_visa",
    confirm: true,
    automatic_payment_methods: { enabled: true, allow_redirects: "never" },
    metadata: {
      orderId,
      buyerId: buyer.id,
    },
    description: "Bechedaw payment security test",
  });
}

async function cleanupCheckoutSession(sessionId: string) {
  await stripe.checkout.sessions.expire(sessionId).catch(() => undefined);
}

describe("payment security audit", () => {
  test("webhook configuration is strict and signature verification rejects invalid requests", async () => {
    assert.match(env.STRIPE_WEBHOOK_SECRET, /^whsec_/);
    assert.match(env.STRIPE_SECRET_KEY, /^(sk|rk)_test_/);

    const event = makeEvent("checkout.session.expired", {
      id: "cs_test_invalid",
      object: "checkout.session",
      metadata: { orderId: new ObjectId().toHexString(), buyerId: "buyer" },
      client_reference_id: new ObjectId().toHexString(),
    });

    const missing = await postWebhook(event, { omitSignature: true });
    assert.equal(missing.status, 400);

    const invalid = await postWebhook(event, {
      signature: "t=1,v1=deadbeef",
    });
    assert.equal(invalid.status, 400);

    const payload = JSON.stringify(event);
    const validSignature = stripe.webhooks.generateTestHeaderString({
      payload,
      secret: env.STRIPE_WEBHOOK_SECRET,
    });
    const tamperedResponse = await fetch(
      `${baseUrl}/api/payments/webhook`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": validSignature,
        },
        body: JSON.stringify({ ...event, id: "evt_tampered" }),
      },
    );
    assert.equal(tamperedResponse.status, 400);
  });

  test("checkout creation rejects own/deleted/missing/reserved listings, tampered amounts and non-owners", async () => {
    const { seller, buyer, listingId } = await setupListing();
    const intruder = await createUser("user");

    const ownListing = await createListing(seller);
    await assert.rejects(
      () =>
        paymentService.createListingOrder(
          { listingId: ownListing.id },
          authUser(seller),
        ),
      (error: unknown) =>
        error instanceof PaymentError &&
        error.status === 400 &&
        /your own listing/i.test(error.message),
    );

    const missingListing = new ObjectId().toHexString();
    await assert.rejects(
      () =>
        paymentService.createListingOrder(
          { listingId: missingListing },
          authUser(buyer),
        ),
      (error: unknown) =>
        error instanceof PaymentError && error.status === 404,
    );

    const deleted = await createListing(seller, { isDeleted: true });
    await assert.rejects(
      () =>
        paymentService.createListingOrder(
          { listingId: deleted.id },
          authUser(buyer),
        ),
      (error: unknown) =>
        error instanceof PaymentError && error.status === 409,
    );

    const reservedByOther = await createListing(seller, {
      status: "reserved",
      reservedBy: intruder.id,
      reservedAt: new Date(),
    });
    await assert.rejects(
      () =>
        paymentService.createListingOrder(
          { listingId: reservedByOther.id },
          authUser(buyer),
        ),
      (error: unknown) =>
        error instanceof PaymentError && error.status === 409,
    );

    // Tampered amount fields must not be accepted by strict API schemas.
    const tamperedOrderBody = await apiRequest("/api/payments/checkout/orders", {
      method: "POST",
      token: buyer.token,
      body: { listingId, amount: 1, price: 1 },
    });
    assert.equal(tamperedOrderBody.status, 400);

    const tamperedCheckoutBody = await apiRequest(
      "/api/payments/create-checkout-session",
      {
        method: "POST",
        token: buyer.token,
        body: {
          orderId: new ObjectId().toHexString(),
          amount: 1,
          paymentStatus: "paid",
        },
      },
    );
    assert.equal(tamperedCheckoutBody.status, 400);

    const orderSummary = await paymentService.createListingOrder(
      { listingId },
      authUser(buyer),
    );

    // A different authenticated user cannot create a checkout for this order.
    const forbiddenCreate = await apiRequest(
      "/api/payments/create-checkout-session",
      {
        method: "POST",
        token: intruder.token,
        body: { orderId: orderSummary.orderId },
      },
    );
    assert.equal(forbiddenCreate.status, 403);

    // Missing session auth is rejected.
    const unauthenticated = await apiRequest(
      `/api/payments/checkout/${orderSummary.orderId}`,
    );
    assert.equal(unauthenticated.status, 401);

    const forbiddenSummary = await apiRequest(
      `/api/payments/checkout/${orderSummary.orderId}`,
      { token: intruder.token },
    );
    assert.equal(forbiddenSummary.status, 403);
  });

  test("successful test-mode payment is verified by signed webhook only, idempotent, and cannot be paid twice", async () => {
    const { seller, buyer, listingId, summary, checkout } =
      await createPendingOrder();
    const intruder = await createUser("user");

    const orderBefore = await orderDoc(summary.orderId);
    assert.equal(orderBefore?.paymentStatus, "pending");

    const statusBefore = await apiRequest(
      `/api/payments/status?orderId=${summary.orderId}`,
      { token: buyer.token },
    );
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.body.data.status, "pending");
    assert.equal(statusBefore.body.data.verified, false);
    assert.equal(statusBefore.body.data.pendingVerification, true);

    // Frontend query tampering cannot flip the server-verified status.
    const tamperedStatus = await apiRequest(
      `/api/payments/status?orderId=${summary.orderId}&status=paid&verified=true`,
      { token: buyer.token },
    );
    assert.equal(tamperedStatus.status, 200);
    assert.equal(tamperedStatus.body.data.status, "pending");
    assert.equal(tamperedStatus.body.data.verified, false);

    const intent = await createRealTestPaymentIntent(summary.orderId, buyer);
    assert.equal(intent.status, "succeeded");
    assert.equal(intent.livemode, false);
    assert.equal(intent.amount_received, 150000);

    const event = makeEvent(
      "checkout.session.completed",
      paidSessionObject(summary.orderId, buyer, checkout, intent.id, {
        metadata: {
          orderId: summary.orderId,
          buyerId: buyer.id,
          listingId,
        },
      }),
    );
    const firstDelivery = await postWebhook(event);
    assert.equal(firstDelivery.status, 200);
    assert.equal(firstDelivery.body.received, true);
    assert.equal(firstDelivery.body.duplicate, false);
    assert.equal(firstDelivery.body.processed, true);

    const orderPaid = await orderDoc(summary.orderId);
    assert.equal(orderPaid?.paymentStatus, "paid");
    assert.equal(orderPaid?.status, "confirmed");
    assert.equal(orderPaid?.stripePaymentIntentId, intent.id);

    const payments = await paymentDocsForOrder(summary.orderId);
    assert.equal(payments.length, 1);
    assert.equal(payments[0]?.status, "paid");
    assert.equal(payments[0]?.stripePaymentIntentId, intent.id);

    const listingAfter = await db
      .collection("listings")
      .findOne({ _id: new ObjectId(listingId) });
    assert.equal(listingAfter?.status, "sold");

    const statusAfter = await apiRequest(
      `/api/payments/status?orderId=${summary.orderId}`,
      { token: buyer.token },
    );
    assert.equal(statusAfter.status, 200);
    assert.equal(statusAfter.body.data.status, "paid");
    assert.equal(statusAfter.body.data.verified, true);
    assert.ok(statusAfter.body.data.transactionId);

    const otherBuyerStatus = await apiRequest(
      `/api/payments/status?orderId=${summary.orderId}`,
      { token: intruder.token },
    );
    assert.equal(otherBuyerStatus.status, 403);

    // Exact duplicate event delivery is acknowledged without reprocessing.
    const duplicateDelivery = await postWebhook(event);
    assert.equal(duplicateDelivery.status, 200);
    assert.equal(duplicateDelivery.body.duplicate, true);
    assert.equal(duplicateDelivery.body.processed, false);

    // A different event id for the same completed session is also idempotent.
    const replayEvent = makeEvent(
      "checkout.session.completed",
      paidSessionObject(summary.orderId, buyer, checkout, intent.id, {
        metadata: {
          orderId: summary.orderId,
          buyerId: buyer.id,
          listingId,
        },
      }),
    );
    const replayDelivery = await postWebhook(replayEvent);
    assert.equal(replayDelivery.status, 200);
    assert.equal(replayDelivery.body.processed, false);

    const paymentsAfterReplay = await paymentDocsForOrder(summary.orderId);
    assert.equal(paymentsAfterReplay.length, 1);
    assert.equal(paymentsAfterReplay[0]?.status, "paid");

    // A second checkout attempt on an already-paid order is rejected.
    const retryCheckout = await apiRequest(
      "/api/payments/create-checkout-session",
      {
        method: "POST",
        token: buyer.token,
        body: { orderId: summary.orderId },
      },
    );
    assert.equal(retryCheckout.status, 409);

    // Seller owns the order and can view its payment; unrelated seller cannot.
    const otherSeller = await createUser("seller");
    const sellerOrderPayments = await apiRequest(
      `/api/payments/order/${summary.orderId}`,
      { token: seller.token },
    );
    assert.equal(sellerOrderPayments.status, 200);
    assert.equal(sellerOrderPayments.body.data.length, 1);
    const otherSellerOrderPayments = await apiRequest(
      `/api/payments/order/${summary.orderId}`,
      { token: otherSeller.token },
    );
    assert.equal(otherSellerOrderPayments.status, 403);

    await cleanupCheckoutSession(checkout.sessionId);
  });

  test("webhook rejects mismatched amount, currency, buyer or missing metadata without marking the order paid", async () => {
    const { buyer, listingId, summary, checkout } = await createPendingOrder();

    const mismatchCases = [
      paidSessionObject(summary.orderId, buyer, checkout, "pi_test_amount", {
        amount_total: 149900,
        metadata: { orderId: summary.orderId, buyerId: buyer.id, listingId },
      }),
      paidSessionObject(summary.orderId, buyer, checkout, "pi_test_currency", {
        currency: "usd",
        metadata: { orderId: summary.orderId, buyerId: buyer.id, listingId },
      }),
      paidSessionObject(summary.orderId, buyer, checkout, "pi_test_buyer", {
        metadata: { orderId: summary.orderId, buyerId: "someone-else" },
      }),
      paidSessionObject(summary.orderId, buyer, checkout, "pi_test_nobuyer", {
        metadata: { orderId: summary.orderId },
      }),
    ];

    for (const sessionObject of mismatchCases) {
      const delivery = await postWebhook(
        makeEvent("checkout.session.completed", sessionObject),
      );
      assert.equal(delivery.status, 400);
    }

    const orderAfter = await orderDoc(summary.orderId);
    assert.equal(orderAfter?.paymentStatus, "pending");
    assert.notEqual(orderAfter?.status, "confirmed");
    const payments = await paymentDocsForOrder(summary.orderId);
    assert.ok(payments.every((payment) => payment.status !== "paid"));

    const listingAfter = await db
      .collection("listings")
      .findOne({ _id: new ObjectId(listingId) });
    assert.equal(listingAfter?.status, "reserved");

    await cleanupCheckoutSession(checkout.sessionId);
  });

  test("declined test card and payment failure webhook leave payment failed, not verified", async () => {
    const { buyer, listingId, summary, checkout } = await createPendingOrder();

    await assert.rejects(
      () =>
        createRealTestPaymentIntent(summary.orderId, buyer, {
          paymentMethod: "pm_card_visa_chargeDeclined",
        }),
      (error: any) =>
        error?.code === "card_declined" || error?.raw?.code === "card_declined",
    );

    const failedIntent = {
      id: "pi_test_declined",
      object: "payment_intent",
      amount: 150000,
      amount_received: 0,
      currency: "bdt",
      status: "requires_payment_method",
      metadata: {
        orderId: summary.orderId,
        buyerId: buyer.id,
        listingId,
      },
      last_payment_error: {
        message: "Your card was declined.",
      },
    };
    const delivery = await postWebhook(
      makeEvent("payment_intent.payment_failed", failedIntent),
    );
    assert.equal(delivery.status, 200);

    const orderAfter = await orderDoc(summary.orderId);
    assert.equal(orderAfter?.paymentStatus, "failed");

    const payments = await paymentDocsForOrder(summary.orderId);
    assert.ok(payments.length >= 1);
    assert.ok(payments.every((payment) => payment.status === "failed"));

    const status = await apiRequest(
      `/api/payments/status?orderId=${summary.orderId}`,
      { token: buyer.token },
    );
    assert.equal(status.status, 200);
    assert.equal(status.body.data.status, "failed");
    assert.equal(status.body.data.verified, false);
    assert.equal(status.body.data.transactionId, null);

    await cleanupCheckoutSession(checkout.sessionId);
  });

  test("expired checkout cancels current order but a stale expired event cannot cancel a retried session", async () => {
    const { buyer, listingId, summary, checkout } =
      await createPendingOrder();

    await stripe.checkout.sessions.expire(checkout.sessionId);

    const retried = await paymentService.createOrderCheckoutSession(
      { orderId: summary.orderId },
      authUser(buyer),
    );
    assert.notEqual(retried.sessionId, checkout.sessionId);

    const orderRetried = await orderDoc(summary.orderId);
    assert.equal(orderRetried?.stripeSessionId, retried.sessionId);
    assert.notEqual(orderRetried?.status, "cancelled");

    const staleExpiredEvent = makeEvent("checkout.session.expired", {
      id: checkout.sessionId,
      object: "checkout.session",
      status: "expired",
      payment_status: "unpaid",
      amount_total: 150000,
      currency: "bdt",
      client_reference_id: summary.orderId,
      metadata: {
        orderId: summary.orderId,
        buyerId: buyer.id,
        listingId,
      },
    });
    const staleDelivery = await postWebhook(staleExpiredEvent);
    assert.equal(staleDelivery.status, 200);

    const orderAfterStale = await orderDoc(summary.orderId);
    assert.notEqual(orderAfterStale?.status, "cancelled");
    assert.equal(orderAfterStale?.paymentStatus, "pending");
    assert.equal(orderAfterStale?.stripeSessionId, retried.sessionId);

    const currentExpiredEvent = makeEvent("checkout.session.expired", {
      id: retried.sessionId,
      object: "checkout.session",
      status: "expired",
      payment_status: "unpaid",
      amount_total: 150000,
      currency: "bdt",
      client_reference_id: summary.orderId,
      metadata: {
        orderId: summary.orderId,
        buyerId: buyer.id,
        listingId,
      },
    });
    const expiredDelivery = await postWebhook(currentExpiredEvent);
    assert.equal(expiredDelivery.status, 200);
    assert.equal(expiredDelivery.body.processed, true);

    const orderCancelled = await orderDoc(summary.orderId);
    assert.equal(orderCancelled?.status, "cancelled");
    assert.equal(orderCancelled?.paymentStatus, "failed");

    const listingReleased = await db
      .collection("listings")
      .findOne({ _id: new ObjectId(listingId) });
    assert.equal(listingReleased?.status, "approved");

    // Cancelled orders cannot be paid via API.
    const cancelledCheckout = await apiRequest(
      "/api/payments/create-checkout-session",
      {
        method: "POST",
        token: buyer.token,
        body: { orderId: summary.orderId },
      },
    );
    assert.equal(cancelledCheckout.status, 409);

    // Nor can a paid webhook for a cancelled order update it to paid.
    const paidAfterCancel = await postWebhook(
      makeEvent(
        "checkout.session.completed",
        paidSessionObject(summary.orderId, buyer, retried, "pi_test_cancelled", {
          metadata: {
            orderId: summary.orderId,
            buyerId: buyer.id,
            listingId,
          },
        }),
      ),
    );
    assert.equal(paidAfterCancel.status, 400);

    const orderStillCancelled = await orderDoc(summary.orderId);
    assert.notEqual(orderStillCancelled?.paymentStatus, "paid");
    assert.equal(orderStillCancelled?.status, "cancelled");

    await cleanupCheckoutSession(retried.sessionId);
  });

  test("duplicate listing checkout requests are serialized and deleted listings become unpayable", async () => {
    const { seller, buyer, listingId } = await setupListing();

    const attempts = await Promise.allSettled([
      paymentService.createListingOrder(
        { listingId },
        authUser(buyer),
      ),
      paymentService.createListingOrder(
        { listingId },
        authUser(buyer),
      ),
    ]);
    const fulfilled = attempts.filter(
      (result): result is PromiseFulfilledResult<any> =>
        result.status === "fulfilled",
    );
    const rejected = attempts.filter(
      (result): result is PromiseRejectedResult =>
        result.status === "rejected",
    );
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.ok(rejected[0]?.reason instanceof PaymentError);
    assert.equal((rejected[0]?.reason as InstanceType<typeof PaymentError>).status, 409);

    const orders = await db
      .collection("orders")
      .find({ listingId: { $in: [new ObjectId(listingId), listingId] } })
      .toArray();
    assert.equal(orders.length, 1);
    const orderId = fulfilled[0]!.value.orderId as string;

    const checkoutAttempts = await Promise.allSettled([
      paymentService.createOrderCheckoutSession(
        { orderId },
        authUser(buyer),
      ),
      paymentService.createOrderCheckoutSession(
        { orderId },
        authUser(buyer),
      ),
    ]);
    const checkoutSessions = checkoutAttempts
      .filter(
        (result): result is PromiseFulfilledResult<any> =>
          result.status === "fulfilled",
      )
      .map((result) => result.value.sessionId as string);
    assert.ok(checkoutSessions.length >= 1);
    assert.equal(new Set(checkoutSessions).size, 1);
    for (const result of checkoutAttempts) {
      if (result.status === "rejected") {
        assert.ok(result.reason instanceof PaymentError);
        assert.equal(result.reason.status, 409);
      }
    }
    const payments = await paymentDocsForOrder(orderId);
    assert.equal(payments.length, 1);

    const sessionId = checkoutSessions[0]!;
    await cleanupCheckoutSession(sessionId);

    // Deleted listing after order creation blocks payment and reports canPay false.
    await db
      .collection("listings")
      .updateOne(
        { _id: new ObjectId(listingId) },
        { $set: { isDeleted: true, updatedAt: new Date() } },
      );

    const summary = await apiRequest(`/api/payments/checkout/${orderId}`, {
      token: buyer.token,
    });
    assert.equal(summary.status, 200);
    assert.equal(summary.body.data.canPay, false);
    assert.match(summary.body.data.unavailableReason, /no longer available/i);

    const blockedCheckout = await apiRequest(
      "/api/payments/create-checkout-session",
      {
        method: "POST",
        token: buyer.token,
        body: { orderId },
      },
    );
    assert.equal(blockedCheckout.status, 409);

    const otherBuyer = await createUser("user");
    const deletedBlocked = await apiRequest(
      "/api/payments/checkout/orders",
      {
        method: "POST",
        token: otherBuyer.token,
        body: { listingId: (await createListing(seller, { isDeleted: true })).id },
      },
    );
    assert.equal(deletedBlocked.status, 409);
  });

  test("listing reservation takeover waits past the checkout session lifetime", async () => {
    const { seller, listingId, listing } = await setupListing();
    const oldBuyer = await createUser("user");
    const newBuyer = await createUser("user");

    const now = new Date();
    await db.collection("listings").updateOne(
      { _id: listing.objectId },
      {
        $set: {
          status: "reserved",
          reservedBy: oldBuyer.id,
          reservedAt: new Date(now.getTime() - 35 * 60 * 1000),
        },
      },
    );
    const tooEarly = await paymentRepository.reserveListing(
      listing.objectId,
      newBuyer.id,
      now,
    );
    assert.equal(tooEarly, null);

    await db.collection("listings").updateOne(
      { _id: listing.objectId },
      {
        $set: {
          reservedAt: new Date(now.getTime() - 40 * 60 * 1000),
        },
      },
    );
    const afterExpiry = await paymentRepository.reserveListing(
      listing.objectId,
      newBuyer.id,
      now,
    );
    assert.ok(afterExpiry);
    assert.equal(afterExpiry?.reservedBy, newBuyer.id);
    assert.equal(afterExpiry?.status, "reserved");

    // Seller cannot reserve their own listing through checkout.
    const own = await paymentService.createListingOrder(
      { listingId: (await createListing(seller)).id },
      authUser(seller),
    ).catch((error) => error);
    assert.ok(own instanceof PaymentError);
    assert.equal(own.status, 400);
  });

  test("admin refund uses Stripe test mode, updates order/payment once, and rejects non-admins/repeats", async () => {
    const { buyer, listingId, summary, checkout } =
      await createPendingOrder();
    const admin = await createUser("admin");

    const intent = await createRealTestPaymentIntent(summary.orderId, buyer);
    assert.equal(intent.status, "succeeded");
    assert.equal(intent.livemode, false);

    const paidDelivery = await postWebhook(
      makeEvent(
        "checkout.session.completed",
        paidSessionObject(summary.orderId, buyer, checkout, intent.id, {
          metadata: {
            orderId: summary.orderId,
            buyerId: buyer.id,
            listingId,
          },
        }),
      ),
    );
    assert.equal(paidDelivery.status, 200);
    assert.equal(paidDelivery.body.processed, true);

    const buyerRefundAttempt = await apiRequest(
      `/api/admin/orders/${summary.orderId}/refund`,
      {
        method: "POST",
        token: buyer.token,
        body: { reason: "Trying to self-refund" },
      },
    );
    assert.equal(buyerRefundAttempt.status, 403);

    const unauthenticatedRefund = await apiRequest(
      `/api/admin/orders/${summary.orderId}/refund`,
      {
        method: "POST",
        body: { reason: "No token refund" },
      },
    );
    assert.equal(unauthenticatedRefund.status, 401);

    const adminRefund = await apiRequest(
      `/api/admin/orders/${summary.orderId}/refund`,
      {
        method: "POST",
        token: admin.token,
        body: { reason: "Customer requested a refund" },
      },
    );
    assert.equal(adminRefund.status, 200);

    const orderRefunded = await orderDoc(summary.orderId);
    assert.equal(orderRefunded?.paymentStatus, "refunded");
    assert.equal(orderRefunded?.refundStatus, "processed");
    assert.equal(orderRefunded?.refundAmount, 1500);
    assert.ok(orderRefunded?.stripeRefundId);

    const payments = await paymentDocsForOrder(summary.orderId);
    assert.equal(payments.length, 1);
    assert.equal(payments[0]?.status, "refunded");
    assert.equal(payments[0]?.refundStatus, "processed");
    assert.equal(payments[0]?.refundAmount, 1500);

    const refunds = await db
      .collection("refunds")
      .find({ orderId: new ObjectId(summary.orderId) })
      .toArray();
    assert.equal(refunds.length, 1);
    assert.equal(refunds[0]?.status, "succeeded");
    assert.equal(refunds[0]?.amountCents, 150000);
    assert.equal(refunds[0]?.active, false);

    const stripeRefunds = await stripe.refunds.list({
      payment_intent: intent.id,
      limit: 10,
    });
    assert.equal(stripeRefunds.data.length, 1);
    assert.equal(stripeRefunds.data[0]?.status, "succeeded");
    assert.equal(stripeRefunds.data[0]?.amount, 150000);
    assert.equal(stripeRefunds.data[0]?.currency, "bdt");

    // Repeating the refund must not create a second Stripe refund.
    const repeatRefund = await apiRequest(
      `/api/admin/orders/${summary.orderId}/refund`,
      {
        method: "POST",
        token: admin.token,
        body: { reason: "Duplicate refund attempt" },
      },
    );
    assert.equal(repeatRefund.status, 409);

    const stripeRefundsAfterRepeat = await stripe.refunds.list({
      payment_intent: intent.id,
      limit: 10,
    });
    assert.equal(stripeRefundsAfterRepeat.data.length, 1);

    const statusAfterRefund = await apiRequest(
      `/api/payments/status?orderId=${summary.orderId}`,
      { token: buyer.token },
    );
    assert.equal(statusAfterRefund.status, 200);
    assert.equal(statusAfterRefund.body.data.status, "refunded");
    assert.equal(statusAfterRefund.body.data.verified, true);

    await cleanupCheckoutSession(checkout.sessionId);
  });

  test("buyer, seller and admin payment history/detail endpoints enforce role scoping", async () => {
    const buyerA = await createUser("user");
    const buyerB = await createUser("user");
    const sellerA = await createUser("seller");
    const sellerB = await createUser("seller");
    const admin = await createUser("admin");

    const listingA = await createListing(sellerA);
    const listingB = await createListing(sellerB);
    const orderAId = new ObjectId();
    const orderBId = new ObjectId();
    await db.collection("orders").insertMany([
      {
        _id: orderAId,
        buyerId: buyerA.id,
        sellerId: sellerA.id,
        listingId: listingA.id,
        amount: 1500,
        currency: "bdt",
        status: "confirmed",
        paymentStatus: "paid",
        stripeSessionId: "cs_test_scope_a",
        stripePaymentIntentId: "pi_test_scope_a",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        _id: orderBId,
        buyerId: buyerB.id,
        sellerId: sellerB.id,
        listingId: listingB.id,
        amount: 1500,
        currency: "bdt",
        status: "confirmed",
        paymentStatus: "paid",
        stripeSessionId: "cs_test_scope_b",
        stripePaymentIntentId: "pi_test_scope_b",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    const paymentAId = new ObjectId();
    const paymentBId = new ObjectId();
    await db.collection("payments").insertMany([
      {
        _id: paymentAId,
        orderId: orderAId,
        buyerId: buyerA.id,
        sellerId: sellerA.id,
        listingId: listingA.id,
        stripeSessionId: "cs_test_scope_a",
        stripePaymentIntentId: "pi_test_scope_a",
        transactionId: "txn_scope_a",
        amount: 1500,
        currency: "bdt",
        paymentMethod: "stripe",
        status: "paid",
        refundAmount: 0,
        paidAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        _id: paymentBId,
        orderId: orderBId,
        buyerId: buyerB.id,
        sellerId: sellerB.id,
        listingId: listingB.id,
        stripeSessionId: "cs_test_scope_b",
        stripePaymentIntentId: "pi_test_scope_b",
        transactionId: "txn_scope_b",
        amount: 1500,
        currency: "bdt",
        paymentMethod: "stripe",
        status: "paid",
        refundAmount: 0,
        paidAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    const buyerAHistory = await apiRequest("/api/payments/history", {
      token: buyerA.token,
    });
    assert.equal(buyerAHistory.status, 200);
    assert.equal(buyerAHistory.body.data.length, 1);
    assert.equal(buyerAHistory.body.data[0].transactionId, "txn_scope_a");

    const buyerADetailOther = await apiRequest(
      `/api/payments/history/${paymentBId.toHexString()}`,
      { token: buyerA.token },
    );
    assert.equal(buyerADetailOther.status, 404);

    const sellerAMyPayments = await apiRequest("/api/payments/my-payments", {
      token: sellerA.token,
    });
    assert.equal(sellerAMyPayments.status, 200);
    assert.equal(sellerAMyPayments.body.data.length, 1);
    assert.equal(sellerAMyPayments.body.data[0].transactionId, "txn_scope_a");

    const adminMyPayments = await apiRequest("/api/payments/my-payments", {
      token: admin.token,
    });
    assert.equal(adminMyPayments.status, 200);
    assert.equal(adminMyPayments.body.data.length, 2);

    const sellerAOrderPayments = await apiRequest(
      `/api/payments/order/${orderAId.toHexString()}`,
      { token: sellerA.token },
    );
    assert.equal(sellerAOrderPayments.status, 200);
    assert.equal(sellerAOrderPayments.body.data.length, 1);

    const sellerBOrderPayments = await apiRequest(
      `/api/payments/order/${orderAId.toHexString()}`,
      { token: sellerB.token },
    );
    assert.equal(sellerBOrderPayments.status, 403);

    const buyerBOrderPayments = await apiRequest(
      `/api/payments/order/${orderAId.toHexString()}`,
      { token: buyerB.token },
    );
    assert.equal(buyerBOrderPayments.status, 403);

    const adminOrderPayments = await apiRequest(
      `/api/payments/order/${orderAId.toHexString()}`,
      { token: admin.token },
    );
    assert.equal(adminOrderPayments.status, 200);
    assert.equal(adminOrderPayments.body.data.length, 1);

    const intruderTransaction = await apiRequest(
      "/api/payments/txn_scope_a",
      { token: buyerB.token },
    );
    assert.equal(intruderTransaction.status, 403);

    const sellerTransaction = await apiRequest("/api/payments/txn_scope_a", {
      token: sellerA.token,
    });
    assert.equal(sellerTransaction.status, 200);

    const adminTransaction = await apiRequest("/api/payments/txn_scope_a", {
      token: admin.token,
    });
    assert.equal(adminTransaction.status, 200);

    const buyerAdminOrders = await apiRequest("/api/admin/orders", {
      token: buyerA.token,
    });
    assert.equal(buyerAdminOrders.status, 403);

    const adminAdminOrders = await apiRequest("/api/admin/orders", {
      token: admin.token,
    });
    assert.equal(adminAdminOrders.status, 200);
  });

  test("concurrent duplicate webhook delivery processes the payment exactly once", async () => {
    const { buyer, listingId, summary, checkout } =
      await createPendingOrder();

    const event = makeEvent(
      "checkout.session.completed",
      paidSessionObject(summary.orderId, buyer, checkout, "pi_test_concurrent", {
        metadata: {
          orderId: summary.orderId,
          buyerId: buyer.id,
          listingId,
        },
      }),
    );

    const results = await Promise.all([
      paymentService.processStripeWebhookEvent(event as any),
      paymentService.processStripeWebhookEvent(event as any),
    ]);
    assert.equal(results.filter((result) => result.processed).length, 1);
    assert.ok(results.some((result) => result.duplicate));

    const orderAfter = await orderDoc(summary.orderId);
    assert.equal(orderAfter?.paymentStatus, "paid");
    const payments = await paymentDocsForOrder(summary.orderId);
    assert.equal(payments.length, 1);
    assert.equal(payments[0]?.status, "paid");

    await cleanupCheckoutSession(checkout.sessionId);
  });

  test("payment failure webhook for an already-paid order cannot downgrade its verified status", async () => {
    const { buyer, listingId, summary, checkout } =
      await createPendingOrder();

    const paidDelivery = await postWebhook(
      makeEvent(
        "checkout.session.completed",
        paidSessionObject(summary.orderId, buyer, checkout, "pi_test_paid_once", {
          metadata: {
            orderId: summary.orderId,
            buyerId: buyer.id,
            listingId,
          },
        }),
      ),
    );
    assert.equal(paidDelivery.status, 200);
    assert.equal(paidDelivery.body.processed, true);

    const failureDelivery = await postWebhook(
      makeEvent("payment_intent.payment_failed", {
        id: "pi_test_paid_once",
        object: "payment_intent",
        amount: 150000,
        amount_received: 150000,
        currency: "bdt",
        metadata: {
          orderId: summary.orderId,
          buyerId: buyer.id,
          listingId,
        },
        last_payment_error: { message: "Late failure event" },
      }),
    );
    assert.equal(failureDelivery.status, 200);

    const orderAfter = await orderDoc(summary.orderId);
    assert.equal(orderAfter?.paymentStatus, "paid");
    const payments = await paymentDocsForOrder(summary.orderId);
    assert.equal(payments.length, 1);
    assert.equal(payments[0]?.status, "paid");

    await cleanupCheckoutSession(checkout.sessionId);
  });

  test("cancelled orders, cancelled checkouts, and tampered paymentStatus payloads are rejected", async () => {
    const buyer = await createUser("user");
    const seller = await createUser("seller");
    const listing = await createListing(seller, { price: 1500 });

    const cancelledOrderId = new ObjectId();
    await db.collection("orders").insertOne({
      _id: cancelledOrderId,
      buyerId: buyer.id,
      sellerId: seller.id,
      listingId: listing.id,
      amount: 1500,
      currency: "bdt",
      status: "cancelled",
      orderStatus: "cancelled",
      paymentStatus: "unpaid",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // 1. Paying for a cancelled order is rejected.
    const payCancelled = await apiRequest(
      "/api/payments/create-checkout-session",
      {
        method: "POST",
        token: buyer.token,
        body: { orderId: cancelledOrderId.toHexString() },
      },
    );
    assert.equal(payCancelled.status, 409);

    // 2. Frontend cannot pass paymentStatus or amount directly.
    const tamperedStatus = await apiRequest(
      "/api/payments/create-checkout-session",
      {
        method: "POST",
        token: buyer.token,
        body: {
          orderId: cancelledOrderId.toHexString(),
          paymentStatus: "paid",
        },
      },
    );
    assert.equal(tamperedStatus.status, 400);

    // 3. Unauthenticated payment requests are rejected.
    const unauth = await apiRequest("/api/payments/create-checkout-session", {
      method: "POST",
      body: { orderId: cancelledOrderId.toHexString() },
    });
    assert.equal(unauth.status, 401);

    // 4. Cancelled checkout (no webhook) leaves order unpaid/pending and unverified.
    const { buyer: pendingBuyer, summary, checkout } =
      await createPendingOrder();
    const statusRes = await apiRequest(
      `/api/payments/status?order_id=${summary.orderId}&session_id=${checkout.sessionId}`,
      { token: pendingBuyer.token },
    );
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.data.verified, false);
    assert.equal(statusRes.body.data.pendingVerification, true);

    await cleanupCheckoutSession(checkout.sessionId);
  });

  test("concurrent create-checkout-session requests for the same orderId create at most one session", async () => {
    const buyer = await createUser("user");
    const seller = await createUser("seller");
    const listing = await createListing(seller, { price: 1800 });

    const created = await apiRequest("/api/payments/checkout/orders", {
      method: "POST",
      token: buyer.token,
      body: { listingId: listing.id },
    });
    assert.equal(created.status, 201);
    const orderId = created.body.data.orderId as string;

    const [first, second] = await Promise.all([
      apiRequest("/api/payments/create-checkout-session", {
        method: "POST",
        token: buyer.token,
        body: { orderId, shippingAddress: "Dhaka, Bangladesh" },
      }),
      apiRequest("/api/payments/create-checkout-session", {
        method: "POST",
        token: buyer.token,
        body: { orderId, shippingAddress: "Dhaka, Bangladesh" },
      }),
    ]);

    const statuses = [first.status, second.status].sort((a, b) => a - b);
    assert.ok(
      (statuses[0] === 201 && statuses[1] === 201) ||
        (statuses[0] === 201 && statuses[1] === 409),
      `Expected [201, 201] or [201, 409], got ${JSON.stringify(statuses)}`,
    );

    const payments = await paymentDocsForOrder(orderId);
    assert.equal(payments.length, 1);
    const sessionId = payments[0]?.stripeSessionId as string;
    assert.ok(sessionId);
    await cleanupCheckoutSession(sessionId);
  });

  test("seller payments and admin transactions endpoints enforce isolation, stats, and sensitive field exclusion", async () => {
    const buyerA = await createUser("user");
    const sellerA = await createUser("seller");
    const sellerB = await createUser("seller");
    const admin = await createUser("admin");

    const listingA = await createListing(sellerA, { price: 2000 });
    const listingB = await createListing(sellerB, { price: 1200 });

    const orderAId = new ObjectId();
    const orderBId = new ObjectId();
    const orderCId = new ObjectId();
    await db.collection("orders").insertMany([
      {
        _id: orderAId,
        buyerId: buyerA.id,
        sellerId: sellerA.id,
        listingId: listingA.id,
        amount: 2000,
        currency: "bdt",
        status: "confirmed",
        paymentStatus: "paid",
        listingSnapshot: { title: "Seller A Item" },
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        _id: orderBId,
        buyerId: buyerA.id,
        sellerId: sellerB.id,
        listingId: listingB.id,
        amount: 1200,
        currency: "bdt",
        status: "pending",
        paymentStatus: "pending",
        listingSnapshot: { title: "Seller B Item" },
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        _id: orderCId,
        buyerId: buyerA.id,
        sellerId: sellerA.id,
        listingId: listingA.id,
        amount: 500,
        currency: "bdt",
        status: "cancelled",
        paymentStatus: "failed",
        listingSnapshot: { title: "Failed Item" },
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    const paymentAId = new ObjectId();
    const paymentBId = new ObjectId();
    const paymentCId = new ObjectId();
    await db.collection("payments").insertMany([
      {
        _id: paymentAId,
        orderId: orderAId,
        buyerId: buyerA.id,
        sellerId: sellerA.id,
        listingId: listingA.id,
        transactionId: "txn_seller_a_paid",
        stripeSessionId: "cs_secret_a",
        stripePaymentIntentId: "pi_secret_a",
        gatewayResponse: { secret: "must-not-leak" },
        amount: 2000,
        currency: "bdt",
        paymentMethod: "stripe",
        status: "paid",
        paidAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        _id: paymentBId,
        orderId: orderBId,
        buyerId: buyerA.id,
        sellerId: sellerB.id,
        listingId: listingB.id,
        transactionId: "txn_seller_b_pending",
        amount: 1200,
        currency: "bdt",
        paymentMethod: "stripe",
        status: "pending",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        _id: paymentCId,
        orderId: orderCId,
        buyerId: buyerA.id,
        sellerId: sellerA.id,
        listingId: listingA.id,
        transactionId: "txn_seller_a_failed",
        amount: 500,
        currency: "bdt",
        paymentMethod: "stripe",
        status: "failed",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    // Seller A only sees Seller A's 2 payments; Seller B only sees Seller B's 1 payment.
    const sellerARes = await apiRequest("/api/seller/payments", {
      token: sellerA.token,
    });
    assert.equal(sellerARes.status, 200);
    assert.equal(sellerARes.body.data.length, 2);
    assert.ok(
      sellerARes.body.data.every(
        (p: { transactionId: string }) =>
          p.transactionId !== "txn_seller_b_pending",
      ),
    );

    const sellerBRes = await apiRequest("/api/seller/payments", {
      token: sellerB.token,
    });
    assert.equal(sellerBRes.status, 200);
    assert.equal(sellerBRes.body.data.length, 1);
    assert.equal(
      sellerBRes.body.data[0].transactionId,
      "txn_seller_b_pending",
    );

    // Buyers and unauthenticated users cannot access /api/seller/payments.
    const buyerSellerPayments = await apiRequest("/api/seller/payments", {
      token: buyerA.token,
    });
    assert.equal(buyerSellerPayments.status, 403);

    const unauthSellerPayments = await apiRequest("/api/seller/payments");
    assert.equal(unauthSellerPayments.status, 401);

    // Non-admins cannot access /api/admin/transactions.
    const sellerAdminTx = await apiRequest("/api/admin/transactions", {
      token: sellerA.token,
    });
    assert.equal(sellerAdminTx.status, 403);

    // Admin sees all 3 transactions + accurate stats, with sensitive fields excluded.
    const adminTx = await apiRequest("/api/admin/transactions", {
      token: admin.token,
    });
    assert.equal(adminTx.status, 200);
    assert.equal(adminTx.body.data.length, 3);
    assert.deepEqual(adminTx.body.meta.stats, {
      totalTransactions: 3,
      paidTransactions: 1,
      pendingTransactions: 1,
      refundedTransactions: 0,
      failedTransactions: 1,
      collectedRevenue: 2000,
    });

    const detailRes = await apiRequest(
      `/api/admin/transactions/${paymentAId.toHexString()}`,
      { token: admin.token },
    );
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.gatewayResponse, undefined);
    assert.equal(detailRes.body.data.stripeSessionId, undefined);
    assert.equal(detailRes.body.data.stripePaymentIntentId, undefined);
  });
});

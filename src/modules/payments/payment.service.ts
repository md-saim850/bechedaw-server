import { ObjectId } from "mongodb";
import { db } from "../../config/database.js";
import { stripe } from "../../config/stripe.js";
import { env } from "../../config/env.js";
export async function createListingCheckout(
  listingId: string,
  buyerId: string,
  buyerEmail: string,
  shippingAddress: string,
) {
  if (!ObjectId.isValid(listingId)) throw new Error("Invalid listing");
  const claimed = await db
    .collection("listings")
    .findOneAndUpdate(
      {
        _id: new ObjectId(listingId),
        status: "approved",
        isDeleted: { $ne: true },
      },
      {
        $set: {
          status: "reserved",
          reservedAt: new Date(),
          reservedBy: buyerId,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    );
  const listing = claimed;
  if (!listing) throw new Error("Listing is no longer available");
  if (String(listing.sellerId) === buyerId) {
    await db
      .collection("listings")
      .updateOne(
        { _id: listing._id, status: "reserved", reservedBy: buyerId },
        {
          $set: { status: "approved" },
          $unset: { reservedAt: "", reservedBy: "" },
        },
      );
    throw new Error("You cannot buy your own listing");
  }
  let orderId: ObjectId | undefined;
  try {
    const listingSnapshot = {
      title: String(listing.title ?? ""),
      image: Array.isArray(listing.images)
        ? String(listing.images[0] ?? "") || null
        : null,
      price: Number(listing.price) || 0,
      categoryId: String(listing.categoryId ?? ""),
      condition: String(listing.condition ?? ""),
      location: String(listing.location ?? ""),
    };
    const order = {
      buyerId,
      sellerId: String(listing.sellerId),
      listingId: listing._id,
      amount: Number(listing.price),
      status: "pending",
      paymentStatus: "unpaid",
      shippingAddress,
      listingSnapshot,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const inserted = await db.collection("orders").insertOne(order);
    orderId = inserted.insertedId;
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        customer_email: buyerEmail,
        client_reference_id: orderId.toString(),
        metadata: { orderId: orderId.toString(), buyerId, listingId },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "bdt",
              unit_amount: Math.round(Number(listing.price) * 100),
              product_data: {
                name: String(listing.title),
                description: String(listing.description || "").slice(0, 500),
              },
            },
          },
        ],
        success_url: `${env.CLIENT_URL}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${env.CLIENT_URL}/checkout/cancel?order_id=${orderId}`,
      },
      { idempotencyKey: `bechedaw-checkout-${orderId}` },
    );
    await db
      .collection("orders")
      .updateOne(
        { _id: orderId },
        { $set: { stripeSessionId: session.id, updatedAt: new Date() } },
      );
    return { url: session.url, orderId: orderId.toString() };
  } catch (error) {
    if (orderId)
      await db
        .collection("orders")
        .updateOne(
          { _id: orderId },
          {
            $set: {
              status: "cancelled",
              paymentStatus: "failed",
              updatedAt: new Date(),
            },
          },
        );
    await db
      .collection("listings")
      .updateOne(
        { _id: listing._id, status: "reserved", reservedBy: buyerId },
        {
          $set: { status: "approved", updatedAt: new Date() },
          $unset: { reservedAt: "", reservedBy: "" },
        },
      );
    throw error;
  }
}
export async function handleCheckoutCompleted(
  session: import("stripe").Stripe.Checkout.Session,
) {
  if (session.payment_status !== "paid") return;
  const orderId = session.metadata?.orderId;
  if (!orderId || !ObjectId.isValid(orderId))
    throw new Error("Missing valid order metadata");
  const order = await db
    .collection("orders")
    .findOne({ _id: new ObjectId(orderId) });
  if (!order) throw new Error("Order not found");
  if (order.paymentStatus === "paid") return;
  const transactionId = String(session.payment_intent || session.id);
  await db
    .collection("payments")
    .updateOne(
      { stripeSessionId: session.id },
      {
        $set: {
          orderId: new ObjectId(orderId),
          transactionId,
          amount: order.amount,
          method: "stripe",
          status: "paid",
          gatewayResponse: {
            checkoutSessionId: session.id,
            paymentIntent: session.payment_intent,
          },
          updatedAt: new Date(),
        },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true },
    );
  await db
    .collection("orders")
    .updateOne(
      { _id: new ObjectId(orderId), paymentStatus: { $ne: "paid" } },
      {
        $set: {
          paymentStatus: "paid",
          status: "confirmed",
          paidAt: new Date(),
          updatedAt: new Date(),
        },
      },
    );
  await db
    .collection("listings")
    .updateOne(
      { _id: order.listingId, status: "reserved" },
      {
        $set: { status: "sold", updatedAt: new Date() },
        $unset: { reservedAt: "", reservedBy: "" },
      },
    );
}
export async function releaseExpiredCheckout(
  session: import("stripe").Stripe.Checkout.Session,
) {
  const orderId = session.metadata?.orderId;
  if (!orderId || !ObjectId.isValid(orderId)) return;
  const order = await db
    .collection("orders")
    .findOne({ _id: new ObjectId(orderId) });
  if (!order || order.paymentStatus === "paid") return;
  await db
    .collection("orders")
    .updateOne(
      { _id: order._id },
      {
        $set: {
          status: "cancelled",
          paymentStatus: "failed",
          updatedAt: new Date(),
        },
      },
    );
  await db
    .collection("listings")
    .updateOne(
      { _id: order.listingId, status: "reserved" },
      {
        $set: { status: "approved", updatedAt: new Date() },
        $unset: { reservedAt: "", reservedBy: "" },
      },
    );
}

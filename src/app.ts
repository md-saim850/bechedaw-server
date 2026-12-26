import express from "express";
import cors from "cors";
import { env } from "./config/env.js";
import listingRoutes from "./modules/listings/listing.routes.js";
import paymentRoutes from "./modules/payments/payment.routes.js";
import userRoutes from "./modules/users/user.routes.js";
import aiRoutes from "./modules/ai/ai.routes.js";
import wishlistRoutes from "./modules/wishlist/wishlist.routes.js";
import reviewRoutes from "./modules/reviews/review.routes.js";
import sellerApplicationRoutes from "./modules/sellerApplication/sellerApplication.routes.js";
import sellerDashboardRoutes from "./modules/sellerDashboard/sellerDashboard.routes.js";
import sellerListingRoutes from "./modules/sellerListings/sellerListing.routes.js";
import sellerSalesRoutes from "./modules/sellerSales/sellerSales.routes.js";
import sellerPurchaseRoutes from "./modules/sellerPurchases/sellerPurchases.routes.js";
import sellerProfileRoutes from "./modules/sellerProfile/sellerProfile.routes.js";
import adminDashboardRoutes from "./modules/adminDashboard/adminDashboard.routes.js";
import adminUsersRoutes from "./modules/adminUsers/adminUsers.routes.js";
import adminSellersRoutes from "./modules/adminSellers/adminSellers.routes.js";
import adminListingsRoutes from "./modules/adminListings/adminListings.routes.js";
import adminCategoriesRoutes from "./modules/adminCategories/adminCategories.routes.js";
import adminOrdersRoutes from "./modules/adminOrders/adminOrders.routes.js";
import adminTransactionsRoutes from "./modules/adminTransactions/adminTransactions.routes.js";
import adminReviewsRoutes from "./modules/adminReviews/adminReviews.routes.js";

import {
  handleCheckoutCompleted,
  releaseExpiredCheckout,
} from "./modules/payments/payment.service.js";

import { stripe } from "./config/stripe.js";

export const app = express();

app.use(cors({ origin: env.CLIENT_URL, credentials: true }));

app.post( "/api/payments/webhook", express.raw({ type: "application/json" }), async (req, res) => {
    const signature = req.headers["stripe-signature"];

    if (!signature) return res.status(400).send("Missing Stripe signature");

    try {
      const event = stripe.webhooks.constructEvent(
        req.body,
        signature,
        env.STRIPE_WEBHOOK_SECRET,
      );
      if (
        event.type === "checkout.session.completed" ||
        event.type === "checkout.session.async_payment_succeeded"
      )
        await handleCheckoutCompleted(event.data.object);
      if (
        event.type === "checkout.session.expired" ||
        event.type === "checkout.session.async_payment_failed"
      )
        await releaseExpiredCheckout(event.data.object);
      res.json({ received: true });
    } catch (error) {
      console.error("Stripe webhook processing failed", error);
      res.status(400).send("Webhook error");
    }
  },
);

app.use(express.json());

app.get("/api/health", (_req, res) =>
  res.json({ status: "ok", service: "bechedaw-api" }),
);

app.use("/api/listings", listingRoutes);

app.use("/api/payments", paymentRoutes);

app.use("/api/users", userRoutes);

app.use("/api/wishlist", wishlistRoutes);

app.use("/api/reviews", reviewRoutes);

app.use("/api/seller-applications", sellerApplicationRoutes);

app.use("/api/seller/dashboard", sellerDashboardRoutes);

app.use("/api/seller/listings", sellerListingRoutes);

app.use("/api/seller/sales", sellerSalesRoutes);

app.use("/api/seller/purchases", sellerPurchaseRoutes);

app.use("/api/seller/profile", sellerProfileRoutes);

app.use("/api/admin/dashboard", adminDashboardRoutes);

app.use("/api/admin/users", adminUsersRoutes);

app.use("/api/admin/sellers", adminSellersRoutes);

app.use("/api/admin/listings", adminListingsRoutes);

app.use("/api/admin/categories", adminCategoriesRoutes);

app.use("/api/admin/orders", adminOrdersRoutes);

app.use("/api/admin/transactions", adminTransactionsRoutes);

app.use("/api/admin/reviews", adminReviewsRoutes);

app.use("/api/ai", aiRoutes);

app.use((_req, res) => res.status(404).json({ message: "Route not found" }));

import express from "express";
import cors from "cors";
import { env } from "./config/env.js";
import listingRoutes from "./modules/listings/listing.routes.js";
import paymentRoutes, {
  paymentWebhookRouter,
} from "./modules/payments/payment.routes.js";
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
import sellerPaymentsRoutes from "./modules/sellerPayments/sellerPayments.routes.js";
import orderRoutes from "./modules/orders/orders.routes.js";
import adminDashboardRoutes from "./modules/adminDashboard/adminDashboard.routes.js";
import adminUsersRoutes from "./modules/adminUsers/adminUsers.routes.js";
import adminSellersRoutes from "./modules/adminSellers/adminSellers.routes.js";
import adminListingsRoutes from "./modules/adminListings/adminListings.routes.js";
import categoryRoutes from "./modules/categories/category.route.js";
import adminCategoriesRoutes from "./modules/adminCategories/adminCategories.routes.js";
import adminOrdersRoutes from "./modules/adminOrders/adminOrders.routes.js";
import adminTransactionsRoutes from "./modules/adminTransactions/adminTransactions.routes.js";
import adminReviewsRoutes from "./modules/adminReviews/adminReviews.routes.js";

const app = express();

app.use(cors({ origin: env.CLIENT_URL, credentials: true }));

// Stripe webhook must receive the raw request body before express.json().
app.use("/api/payments/webhook", paymentWebhookRouter);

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

app.use("/api/seller/payments", sellerPaymentsRoutes);

app.use("/api/orders", orderRoutes);

app.use("/api/admin/dashboard", adminDashboardRoutes);

app.use("/api/admin/users", adminUsersRoutes);

app.use("/api/admin/sellers", adminSellersRoutes);

app.use("/api/admin/listings", adminListingsRoutes);

app.use("/api/categories", categoryRoutes);

app.use("/api/admin/categories", adminCategoriesRoutes);

app.use("/api/admin/orders", adminOrdersRoutes);

app.use("/api/admin/transactions", adminTransactionsRoutes);

app.use("/api/admin/reviews", adminReviewsRoutes);

app.use("/api/ai", aiRoutes);

app.use((_req, res) => res.status(404).json({ message: "Route not found" }));

app.use(
  (
    error: unknown,
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    if (res.headersSent) return next(error);

    if (
      error instanceof SyntaxError &&
      "status" in error &&
      (error as { status?: number }).status === 400
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid request body" });
    }

    console.error(
      "Unhandled server error:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return res
      .status(500)
      .json({ success: false, message: "Internal server error" });
  },
);

export default app;

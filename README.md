# Bechedaw API

**Bechedaw API** is the backend service for Bechedaw, a multi-vendor marketplace application. It provides REST APIs for marketplace listings, user and seller workflows, orders, payments, reviews, dashboards, analytics, and the AI-powered shopping assistant.

This repository contains the **backend**. The Next.js frontend is maintained separately.

## Related Repository

- **Frontend:** [bechedaw-client](https://github.com/md-saim850/bechedaw-client)
- **Backend:** [bechedaw-server](https://github.com/md-saim850/bechedaw-server)

## Features

- **Authentication and authorization:** Verify Better Auth JWTs and protect routes using role-based access control.
- **Marketplace listings:** Retrieve and manage product listings and listing-related data.
- **Categories:** Public category endpoints and admin category management.
- **Seller applications:** Submit seller applications and support administrative review and approval.
- **Seller dashboard:** Seller listings, sales, purchases, profile, and payment-related data.
- **Orders:** Create and manage marketplace orders.
- **Payments:** Stripe Checkout and webhook handling.
- **Reviews:** Marketplace reviews and administrative review management.
- **Wishlist:** Manage buyer wishlist data.
- **Admin dashboard:** User, seller, listing, order, transaction, review, category, and analytics endpoints.
- **AI shopping assistant:** Gemini-powered shopping assistance through the AI module.

## Tech Stack

| Technology | Purpose |
| --- | --- |
| Node.js | JavaScript runtime |
| TypeScript | Backend language and type safety |
| Express 5 | REST API framework |
| MongoDB | Database |
| Better Auth | Authentication integration |
| jose | JWT verification |
| Stripe | Checkout and payment processing |
| Google Gemini API | AI shopping assistant |
| Zod | Environment and data validation |
| Multer | File upload handling |
| Nodemon + tsx | Local development |

## Getting Started

### Prerequisites

- Node.js 20 or later
- npm
- MongoDB database
- Better Auth configuration used by the frontend
- Stripe account and API keys
- Gemini API key (for AI assistant functionality)

### 1. Clone the repository

```bash
git clone https://github.com/md-saim850/bechedaw-server.git
cd bechedaw-server
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create a `.env` file in the project root:

```env
# Server
PORT=5000
CLIENT_URL=http://localhost:3000

# MongoDB
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster-url>/
DB_NAME=bechedaw

# Better Auth / JWT verification
BETTER_AUTH_URL=http://localhost:3000
AUTH_ISSUER=http://localhost:3000
AUTH_AUDIENCE=http://localhost:3000

# Stripe
STRIPE_SECRET_KEY=sk_test_your_stripe_secret_key
STRIPE_WEBHOOK_SECRET=whsec_your_webhook_signing_secret

# Google Gemini (optional; required for AI assistant features)
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=your_supported_gemini_model
```

Update the URLs and credentials for your local or deployed environment. The values for `CLIENT_URL`, `BETTER_AUTH_URL`, `AUTH_ISSUER`, and `AUTH_AUDIENCE` must match your actual frontend and authentication/JWT configuration. The server validates required environment variables at startup.

**Security:** Never commit your real `.env` file, database credentials, Stripe keys, webhook secrets, or Gemini API key.

### 4. Run the development server

```bash
npm run dev
```

The API uses port `5000` by default. If you change `PORT`, use that port in your frontend API configuration as well.

### 5. Check server health

Once the server is running, open:

```text
http://localhost:5000/api/health
```

A successful response looks like:

```json
{
  "status": "ok",
  "service": "bechedaw-api"
}
```

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the development server with Nodemon and tsx |
| `npm run build` | Compile TypeScript using the project configuration |
| `npm run seed:categories` | Run the category seed script |
| `npm run seed:listings` | Run the listing seed script |
| `npm test` | Run the payment security tests |

## API Overview

All application routes are mounted under the `/api` prefix.

| Base path | Description |
| --- | --- |
| `/api/health` | Health check |
| `/api/listings` | Marketplace listings |
| `/api/categories` | Public categories |
| `/api/users` | User-related operations |
| `/api/wishlist` | Buyer wishlist |
| `/api/reviews` | Reviews |
| `/api/orders` | Orders |
| `/api/payments` | Payment and checkout operations |
| `/api/payments/webhook` | Stripe webhook |
| `/api/seller-applications` | Seller applications |
| `/api/seller/dashboard` | Seller dashboard |
| `/api/seller/listings` | Seller listing management |
| `/api/seller/sales` | Seller sales |
| `/api/seller/purchases` | Seller purchase information |
| `/api/seller/profile` | Seller profile |
| `/api/seller/payments` | Seller payment information |
| `/api/admin/dashboard` | Admin dashboard and analytics |
| `/api/admin/users` | Admin user management |
| `/api/admin/sellers` | Admin seller management |
| `/api/admin/listings` | Admin listing management |
| `/api/admin/categories` | Admin category management |
| `/api/admin/orders` | Admin order management |
| `/api/admin/transactions` | Admin transaction management |
| `/api/admin/reviews` | Admin review management |
| `/api/ai` | AI shopping assistant |

For exact HTTP methods, request parameters, validation rules, and response formats, refer to the route and controller files in `src/modules`.

## Authentication and Authorization

Protected endpoints use Better Auth-compatible JWT verification. The API validates tokens and applies role-based authorization for buyer, seller, and admin operations.

The frontend and backend authentication settings must agree. In production, configure the frontend origin in `CLIENT_URL` and ensure the issuer and audience values match the token configuration.

## Stripe Payments

The payment module integrates with Stripe. The webhook route is registered before the JSON body parser so Stripe signature verification can use the raw request body.

For local webhook testing, configure Stripe to forward events to:

```text
http://localhost:5000/api/payments/webhook
```

Use the webhook signing secret generated for that endpoint as `STRIPE_WEBHOOK_SECRET`. Do not use a live secret for local test-mode development.

## Project Structure

The backend follows a modular structure. Feature-specific routes and logic are organized under `src/modules`.

```text
bechedaw-server/
├── api/
│   └── index.ts
├── src/
│   ├── config/          # Environment, database, and Stripe configuration
│   ├── middleware/      # Authentication and authorization middleware
│   ├── modules/         # Feature modules and API routes
│   ├── scripts/         # Database seed scripts
│   ├── types/           # Shared TypeScript types
│   ├── app.ts            # Express app and route registration
│   └── server.ts         # Database connection and server startup
├── tests/                # Automated tests
├── nodemon.json
├── tsconfig.json
└── package.json
```

Most feature modules keep their route handlers and related business logic together to make the API easier to maintain and extend.

## Deployment

The repository includes a Vercel configuration for deployment. Before deploying:

1. Set all required environment variables in the hosting provider.
2. Set `CLIENT_URL` to the deployed frontend origin.
3. Configure `BETTER_AUTH_URL`, `AUTH_ISSUER`, and `AUTH_AUDIENCE` to match the deployed authentication setup.
4. Allow the frontend origin in the backend CORS configuration.
5. Configure MongoDB network access for the deployment environment.
6. Add the production Stripe webhook endpoint in the Stripe dashboard and set its signing secret.
7. Add a Gemini API key if AI assistant features are enabled.
8. Test health, authentication, listing, seller approval, order, checkout, and webhook flows after deployment.

## Author

**MD. Saim**

- GitHub: [@md-saim850](https://github.com/md-saim850)
- Portfolio: [mdsaim.vercel.app](https://mdsaim.vercel.app/)

---

If you find a bug or have a suggestion, please open an issue in this repository.

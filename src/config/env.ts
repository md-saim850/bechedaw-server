import "dotenv/config";
import { z } from "zod";
const schema = z.object({
  PORT: z.coerce.number().default(5000),
  CLIENT_URL: z.string().url(),
  MONGODB_URI: z.string().min(1),
  DB_NAME: z.string().default("bechedaw"),
  BETTER_AUTH_URL: z.string().url(),
  AUTH_ISSUER: z.string().url(),
  AUTH_AUDIENCE: z.string().url(),
  STRIPE_SECRET_KEY: z
    .string()
    .min(1)
    .refine(
      (value) => /^(sk|rk)_(test|live)_/.test(value),
      "STRIPE_SECRET_KEY must be a Stripe secret or restricted API key",
    ),
  STRIPE_WEBHOOK_SECRET: z
    .string()
    .min(1)
    .refine(
      (value) => /^whsec_[A-Za-z0-9]+$/.test(value) && value.length >= 20,
      "STRIPE_WEBHOOK_SECRET must be a Stripe webhook signing secret (whsec_...)",
    ),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().optional(),
});
export const env = schema.parse(process.env);

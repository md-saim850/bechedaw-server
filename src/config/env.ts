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
  STRIPE_SECRET_KEY: z.string().min(1),
  STRIPE_WEBHOOK_SECRET: z.string().min(1),
  GEMINI_API_KEY: z.string().optional(),
});
export const env = schema.parse(process.env);

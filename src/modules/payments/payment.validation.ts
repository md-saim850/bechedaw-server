import { z } from "zod";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

const objectIdSchema = z
  .string()
  .trim()
  .regex(OBJECT_ID_PATTERN, "Invalid identifier");

export const paymentStatusSchema = z.enum([
  "pending",
  "paid",
  "failed",
  "refunded",
]);

const paymentDateSchema = z.union([
  z.date(),
  z.string().trim().min(1, "Invalid date"),
]);

export const paymentHistoryQuerySchema = z
  .object({
    orderId: objectIdSchema.optional(),
    buyerId: z.string().trim().min(1).max(100).optional(),
    sellerId: z.string().trim().min(1).max(100).optional(),
    status: paymentStatusSchema.optional(),
    dateFrom: paymentDateSchema.optional(),
    dateTo: paymentDateSchema.optional(),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    sort: z.enum(["newest", "oldest"]).optional(),
  })
  .strict();

export const createCheckoutSessionSchema = z
  .object({
    orderId: objectIdSchema.optional(),
    listingId: objectIdSchema.optional(),
    shippingAddress: z
      .string({ invalid_type_error: "Shipping address must be text" })
      .trim()
      .min(1, "Shipping address is required")
      .max(500, "Shipping address must be 500 characters or fewer")
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.orderId && !value.listingId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["orderId"],
        message: "orderId or listingId is required",
      });
    }

    if (value.orderId && value.listingId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["orderId"],
        message: "Provide either orderId or listingId, not both",
      });
    }

    if (value.listingId && !value.shippingAddress) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["shippingAddress"],
        message: "Shipping address is required",
      });
    }
  });

export const createListingOrderSchema = z
  .object({
    listingId: objectIdSchema,
  })
  .strict();

export type CreateListingOrderInput = z.infer<
  typeof createListingOrderSchema
>;

export const checkoutOrderParamsSchema = z
  .object({
    orderId: objectIdSchema,
  })
  .strict();

export const buyerPaymentHistoryQuerySchema = z
  .object({
    search: z
      .string({ invalid_type_error: "Search must be text" })
      .trim()
      .max(120, "Search query is too long")
      .optional(),
    status: z
      .union([paymentStatusSchema, z.literal("all")])
      .optional(),
    page: z.coerce
      .number({ invalid_type_error: "Page must be a number" })
      .int("Page must be a whole number")
      .min(1, "Page must be at least 1")
      .optional(),
    limit: z.coerce
      .number({ invalid_type_error: "Limit must be a number" })
      .int("Limit must be a whole number")
      .min(1, "Limit must be at least 1")
      .max(50, "Limit must be 50 or fewer")
      .optional(),
    sort: z.enum(["newest", "oldest"]).optional(),
  })
  .strict();

export type BuyerPaymentHistoryQueryInput = z.infer<
  typeof buyerPaymentHistoryQuerySchema
>;

export const paymentIdParamsSchema = z
  .object({
    paymentId: objectIdSchema,
  })
  .strict();

export const paymentStatusQuerySchema = z
  .object({
    orderId: objectIdSchema.optional(),
    sessionId: z
      .string()
      .trim()
      .min(1, "sessionId cannot be empty")
      .max(255, "sessionId is too long")
      .optional(),
  })
  .strict()
  .refine((value) => Boolean(value.orderId || value.sessionId), {
    message: "orderId or sessionId is required",
  });

export type PaymentStatusQueryInput = z.infer<
  typeof paymentStatusQuerySchema
>;

export const myPaymentsQuerySchema = z
  .object({
    status: z.union([paymentStatusSchema, z.literal("all")]).optional(),
    page: z.coerce
      .number({ invalid_type_error: "Page must be a number" })
      .int("Page must be a whole number")
      .min(1, "Page must be at least 1")
      .optional(),
    limit: z.coerce
      .number({ invalid_type_error: "Limit must be a number" })
      .int("Limit must be a whole number")
      .min(1, "Limit must be at least 1")
      .max(50, "Limit must be 50 or fewer")
      .optional(),
    sort: z.enum(["newest", "oldest"]).optional(),
  })
  .strict();

export const transactionIdParamsSchema = z
  .object({
    transactionId: z
      .string({ invalid_type_error: "Transaction id must be text" })
      .trim()
      .min(1, "Transaction id is required")
      .max(255, "Transaction id is too long"),
  })
  .strict();

export type MyPaymentsQueryInput = z.infer<typeof myPaymentsQuerySchema>;

export const createOrderCheckoutSessionSchema = z
  .object({
    orderId: objectIdSchema,
    shippingAddress: z
      .string({ invalid_type_error: "Shipping address must be text" })
      .trim()
      .min(1, "Shipping address cannot be empty")
      .max(500, "Shipping address must be 500 characters or fewer")
      .optional(),
  })
  .strict();

export type CreateOrderCheckoutSessionInput = z.infer<
  typeof createOrderCheckoutSessionSchema
>;

export type CreateCheckoutSessionInput = z.infer<
  typeof createCheckoutSessionSchema
>;

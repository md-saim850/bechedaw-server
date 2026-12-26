import { z } from "zod";

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

const objectIdSchema = z
  .string()
  .trim()
  .regex(OBJECT_ID_PATTERN, "Invalid identifier");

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

export type CreateCheckoutSessionInput = z.infer<
  typeof createCheckoutSessionSchema
>;

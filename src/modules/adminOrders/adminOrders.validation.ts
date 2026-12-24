import { z } from "zod";

export const refundAdminOrderSchema = z
  .object({
    reason: z
      .string({ required_error: "Refund reason is required" })
      .trim()
      .min(3, "Refund reason must be at least 3 characters")
      .max(500, "Refund reason must be 500 characters or fewer"),
  })
  .strict();

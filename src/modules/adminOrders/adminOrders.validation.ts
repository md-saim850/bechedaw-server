import { z } from "zod";

export const refundAdminOrderSchema = z
  .object({
    reason: z
      .string({ required_error: "Refund reason is required" })
      .trim()
      .min(3, "Refund reason must be at least 3 characters")
      .max(500, "Refund reason must be 500 characters or fewer"),
    amount: z
      .number({
        invalid_type_error: "Refund amount must be a number",
      })
      .finite("Refund amount must be a valid number")
      .positive("Refund amount must be greater than zero")
      .refine(
        (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6,
        "Refund amount can have at most two decimal places",
      )
      .optional(),
  })
  .strict();

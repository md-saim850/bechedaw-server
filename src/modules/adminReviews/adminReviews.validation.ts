import { z } from "zod";

export const removeAdminReviewSchema = z
  .object({
    reason: z
      .string({ invalid_type_error: "Removal reason must be text" })
      .trim()
      .max(500, "Removal reason must be 500 characters or fewer")
      .refine(
        (value) => value.length === 0 || value.length >= 3,
        "Removal reason must be at least 3 characters",
      )
      .optional()
      .default(""),
  })
  .strict();

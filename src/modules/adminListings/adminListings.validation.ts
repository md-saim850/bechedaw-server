import { z } from "zod";

export const adminListingReviewSchema = z
  .object({
    status: z.enum(["approved", "rejected"]),
    rejectionReason: z
      .string()
      .trim()
      .max(1000, "Rejection reason must be 1000 characters or fewer")
      .optional()
      .default(""),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.status === "rejected" && !value.rejectionReason) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["rejectionReason"],
        message: "Rejection reason is required",
      });
    }
  });

export const adminListingFeatureSchema = z
  .object({
    featured: z.boolean({
      invalid_type_error: "featured must be a boolean",
    }),
  })
  .strict();

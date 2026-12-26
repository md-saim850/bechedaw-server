import { z } from "zod";

export const sellerApplicationSchema = z.object({
  businessName: z
    .string()
    .trim()
    .min(2, "Business name must be at least 2 characters")
    .max(120, "Business name must be 120 characters or fewer"),
  description: z
    .string()
    .trim()
    .min(10, "Business description must be at least 10 characters")
    .max(2000, "Business description must be 2000 characters or fewer"),
  address: z
    .string()
    .trim()
    .min(5, "Business address must be at least 5 characters")
    .max(500, "Business address must be 500 characters or fewer"),
  phone: z
    .string()
    .trim()
    .min(6, "Contact phone must be at least 6 characters")
    .max(30, "Contact phone must be 30 characters or fewer")
    .regex(/^[0-9+\-\s().]+$/, "Enter a valid contact phone number"),
  logo: z
    .string()
    .trim()
    .max(1000, "Logo URL must be 1000 characters or fewer")
    .url("Logo must be a valid image URL")
    .optional()
    .or(z.literal("")),
});

export const adminReviewSchema = z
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

export type SellerApplicationSchemaInput = z.infer<
  typeof sellerApplicationSchema
>;
export type AdminReviewSchemaInput = z.infer<typeof adminReviewSchema>;

import { z } from "zod";
import { updateProfileSchema } from "../users/users.validation.js";

const BUSINESS_PHONE_PATTERN = /^[0-9+\-\s().]+$/;

const businessUpdateSchema = z
  .object({
    businessName: z
      .string()
      .trim()
      .min(2, "Business name must be at least 2 characters")
      .max(120, "Business name must be 120 characters or fewer")
      .optional(),
    description: z
      .string()
      .trim()
      .min(10, "Business description must be at least 10 characters")
      .max(2000, "Business description must be 2000 characters or fewer")
      .optional(),
    phone: z
      .string()
      .trim()
      .min(6, "Business phone must be at least 6 characters")
      .max(30, "Business phone must be 30 characters or fewer")
      .regex(
        BUSINESS_PHONE_PATTERN,
        "Enter a valid business phone number",
      )
      .optional(),
    address: z
      .string()
      .trim()
      .min(5, "Business address must be at least 5 characters")
      .max(500, "Business address must be 500 characters or fewer")
      .optional(),
  })
  .strict();

/**
 * Reuses the existing user profile personal-field validation and adds the
 * seller business fields. Both objects are strict so callers cannot smuggle
 * fields such as role, sellerStatus or email through this endpoint.
 */
export const updateSellerProfileSchema = updateProfileSchema
  .extend({
    business: businessUpdateSchema.optional(),
  })
  .strict();

export type UpdateSellerProfileSchemaInput = z.infer<
  typeof updateSellerProfileSchema
>;

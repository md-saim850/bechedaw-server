import { z } from "zod";

const nameSchema = z
  .string({ required_error: "Category name is required" })
  .trim()
  .min(1, "Category name is required")
  .max(100, "Category name must be 100 characters or fewer");

const descriptionSchema = z
  .string()
  .trim()
  .max(1000, "Description must be 1000 characters or fewer");

const imageUrlSchema = z
  .string()
  .trim()
  .url("Image must be a valid URL")
  .max(1000, "Image URL must be 1000 characters or fewer")
  .refine(
    (value) => /^https?:\/\//i.test(value),
    "Image URL must start with http or https",
  );

const imageSchema = z.preprocess(
  (value) => {
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed === "" ? null : trimmed;
    }
    return value;
  },
  imageUrlSchema.nullable(),
);

const isActiveSchema = z.boolean({
  invalid_type_error: "isActive must be a boolean",
});

export const createAdminCategorySchema = z
  .object({
    name: nameSchema,
    description: descriptionSchema.optional().default(""),
    image: imageSchema.optional().default(null),
    isActive: isActiveSchema.optional().default(true),
  })
  .strict();

export const updateAdminCategorySchema = z
  .object({
    name: nameSchema.optional(),
    description: descriptionSchema.optional(),
    image: imageSchema.optional(),
    isActive: isActiveSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one category field is required",
  });

export const updateAdminCategoryStatusSchema = z
  .object({
    isActive: isActiveSchema,
  })
  .strict();

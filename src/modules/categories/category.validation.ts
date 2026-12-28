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

const imageSchema = z.preprocess((value) => {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  return value;
}, imageUrlSchema.nullable());

const iconSchema = z.preprocess(
  (value) => {
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed === "" ? null : trimmed;
    }
    return value;
  },
  z
    .string()
    .trim()
    .max(120, "Icon must be 120 characters or fewer")
    .nullable(),
);

const slugValidationSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "Category slug is required")
  .max(120, "Category slug must be 120 characters or fewer")
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "Slug may only contain lowercase letters, numbers and hyphens",
  );

const optionalSlugSchema = z.preprocess((value) => {
  if (typeof value === "string") {
    const trimmed = value.trim().toLowerCase();
    return trimmed === "" ? undefined : trimmed;
  }
  return value;
}, slugValidationSchema.optional());

const isActiveSchema = z.boolean({
  invalid_type_error: "isActive must be a boolean",
});

export const createCategorySchema = z
  .object({
    name: nameSchema,
    slug: optionalSlugSchema,
    description: descriptionSchema.optional().default(""),
    image: imageSchema.optional().default(null),
    icon: iconSchema.optional().default(null),
    isActive: isActiveSchema.optional().default(true),
  })
  .strict();

export const updateCategorySchema = z
  .object({
    name: nameSchema.optional(),
    slug: optionalSlugSchema,
    description: descriptionSchema.optional(),
    image: imageSchema.optional(),
    icon: iconSchema.optional(),
    isActive: isActiveSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one category field is required",
  });

export const updateCategoryStatusSchema = z
  .object({
    isActive: isActiveSchema,
  })
  .strict();

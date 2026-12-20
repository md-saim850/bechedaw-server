import { z } from "zod";

const PHONE_PATTERN = /^[0-9+\-\s().]+$/;
const ALLOWED_IMAGE_HOSTS = new Set([
  "i.ibb.co",
  "i.ibb.co.com",
  "images.unsplash.com",
  "i.pravatar.cc",
]);

function isValidImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      ALLOWED_IMAGE_HOSTS.has(url.hostname.toLowerCase()) &&
      url.pathname.length > 1 &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

const profileAddressSchema = z
  .object({
    division: z
      .string()
      .trim()
      .max(60, "Division must be 60 characters or fewer")
      .optional(),
    district: z
      .string()
      .trim()
      .max(60, "District must be 60 characters or fewer")
      .optional(),
    area: z
      .string()
      .trim()
      .max(100, "Area / City must be 100 characters or fewer")
      .optional(),
    fullAddress: z
      .string()
      .trim()
      .max(300, "Full address must be 300 characters or fewer")
      .optional(),
  })
  .strict();

export const updateProfileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Full name must be at least 2 characters")
      .max(100, "Full name must be 100 characters or fewer")
      .optional(),
    image: z
      .string()
      .trim()
      .max(1000, "Image URL must be 1000 characters or fewer")
      .refine(
        (value) => value === "" || isValidImageUrl(value),
        "Profile image must be a valid HTTPS image URL",
      )
      .optional(),
    phone: z
      .string()
      .trim()
      .max(30, "Phone number must be 30 characters or fewer")
      .refine(
        (value) =>
          value === "" || (value.length >= 6 && PHONE_PATTERN.test(value)),
        "Enter a valid phone number",
      )
      .optional(),
    address: profileAddressSchema.optional(),
  })
  .strict();

export type UpdateProfileSchemaInput = z.infer<typeof updateProfileSchema>;

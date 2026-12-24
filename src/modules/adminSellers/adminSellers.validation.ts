import { z } from "zod";

export const adminSellerSuspensionSchema = z
  .object({
    suspended: z.boolean({
      message: "suspended must be a boolean",
    }),
  })
  .strict();

export const adminSellerBanSchema = z
  .object({
    isBanned: z.boolean({
      message: "isBanned must be a boolean",
    }),
  })
  .strict();

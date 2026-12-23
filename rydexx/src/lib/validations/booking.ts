import { z } from "zod";

export const bookingCreateSchema = z.object({
  quoteId: z.string({
    message: "quoteId is required — create a locked quote first",
  }).regex(/^[a-f0-9]{24}$/i, "Invalid quote ID"),
  mobileNumber: z.union([z.string(), z.number()]).optional().refine(
    (val) => {
      if (val === undefined) return true;
      const digits = String(val).replace(/\D/g, "");
      return digits.length >= 7 && digits.length <= 15;
    },
    {
      message: "Invalid mobile number format",
    }
  ),
});

export type BookingCreateInput = z.infer<typeof bookingCreateSchema>;

import { z } from "zod";
import { CUSTOM_FIELD_KEYS } from "@/lib/custom-fields";

/** Values of the extra fields on a contact or a product; left out, nothing changes. */
export const customFieldsInput = z
  .partialRecord(z.enum(CUSTOM_FIELD_KEYS), z.string().trim().max(200, "At most 200 characters"))
  .optional();

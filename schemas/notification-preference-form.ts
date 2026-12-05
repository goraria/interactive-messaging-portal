import { z } from "@gorth-com/structure/cores/zod";

export const notificationPreferenceFormSchema = z.object({
  activity: z.enum(["all", "none"]),
});

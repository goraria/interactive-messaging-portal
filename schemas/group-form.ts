import { z } from "@gorth-com/structure/cores/zod";

export const newGroupFormSchema = z.object({
  title: z.string().trim().min(1).max(200),
  participantIds: z
    .array(z.string())
    .min(1, "Select at least one participant."),
});

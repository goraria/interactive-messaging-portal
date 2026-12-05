import { z } from "@gorth-com/structure/cores/zod";

export const messageComposerFormSchema = z.object({
  content: z.string().max(4000),
});
export const conversationSearchFormSchema = z.object({
  query: z.string().trim().min(1).max(200),
});
export const conversationMemberFormSchema = z.object({
  userId: z.string().min(1),
});
